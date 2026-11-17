import React, { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { LocationKeys } from "@/types/types.js";
import { create, type ReactTestRenderer } from "react-test-renderer";
import {
  getCoreRowModel,
  getPaginationRowModel,
  useReactTable,
  type ColumnDef,
} from "@tanstack/react-table";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components", async () => {
  const atoms = await import("../atoms/table");
  return {
    ...atoms,
    Table: (props: React.ComponentProps<typeof atoms.Table>) => (
      <atoms.Table
        {...props}
        containerProps={{
          ...props.containerProps,
          ...{ "data-testid": "table-scroll-container" },
        }}
      />
    ),
    TableLabel: ({ children }: { children: React.ReactNode }) => children,
    ListViewMarker: () => null,
  };
});
vi.mock("@/lib", async () => import("../../lib/utils"));
vi.mock("@/hooks/useTranslation.js", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, number>) => {
      if (key === "loading") return "Loading...";
      if (key === "dataTable.label") return "Data table";
      if (key === "dataTable.caption") return "Scrollable data table";
      if (key === "dataTable.selectionSummary") {
        return `${values?.selected} of ${values?.loaded} loaded rows selected`;
      }
      return key;
    },
  }),
}));
vi.mock("@/universal_components/EmptyState.js", () => ({
  EmptyState: () => null,
}));

import { ListTable } from "./ListTable";

const data = Array.from({ length: 53 }, (_, index) => ({
  id: `record-${index + 1}`,
}));
const columns: ColumnDef<(typeof data)[number]>[] = [
  { accessorKey: "id", header: "Record" },
];

function Fixture({
  pageSize,
  pageIndex = 0,
  selected = false,
}: {
  pageSize: number;
  pageIndex?: number;
  selected?: boolean;
}) {
  const table = useReactTable({
    data,
    columns,
    state: {
      pagination: { pageSize, pageIndex },
      columnPinning: { left: ["id"] },
      rowSelection: selected ? { "0": true } : {},
    },
    getCoreRowModel: getCoreRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });
  return (
    <ListTable
      tableId="products-list-view"
      table={table}
      columns={columns}
      isFiltered={false}
      Paginate={null}
    />
  );
}

describe("ListTable pagination row sizing", () => {
  let renderer: ReactTestRenderer | undefined;
  const rowNodes: { style: { height?: string }; scrollWidth: number }[] = [];
  let viewportHeight = 1000;

  beforeEach(() => {
    rowNodes.length = 0;
    viewportHeight = 1000;
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
  });

  afterEach(async () => {
    await act(async () => renderer?.unmount());
    vi.unstubAllGlobals();
  });

  it("keeps paginated and partial rows intrinsic while preserving pinning and selection", async () => {
    await act(async () => {
      renderer = create(<Fixture pageSize={10} />, {
        createNodeMock: ({ type }) => {
          if (type === "tr") {
            const row = { style: {}, scrollWidth: 1200 };
            rowNodes.push(row);
            return row;
          }
          return {
            get clientHeight() {
              return viewportHeight;
            },
            scrollWidth: 900,
            style: {},
            closest: () => null,
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
          };
        },
      });
    });

    for (const [pageSize, pageIndex, expectedCount, height] of [
      [10, 0, 10, 1000],
      [50, 0, 50, 1000],
      [50, 0, 50, 1400],
      [50, 0, 50, 600],
      [10, 0, 10, 1000],
      [50, 1, 3, 1400],
      [3, 17, 2, 1400],
      [1, 52, 1, 1400],
    ]) {
      viewportHeight = height;
      await act(async () => {
        renderer?.update(
          <Fixture pageSize={pageSize} pageIndex={pageIndex} selected />,
        );
      });
      const rows = renderer?.root.findByType("tbody").findAllByType("tr") ?? [];
      expect(rows).toHaveLength(expectedCount);
      const labels = rows.map(
        (row) => row.findByType("td").findByType("div").props.title,
      );
      expect(labels).toEqual(
        data
          .slice(pageSize * pageIndex, pageSize * pageIndex + pageSize)
          .map((row) => row.id),
      );
      // Cell content may grow a table row; the viewport must never size it.
      expect(rowNodes.every((row) => row.style.height === undefined)).toBe(
        true,
      );
      expect(
        rows.every((row) => row.props.className.includes("h-[30px]")),
      ).toBe(true);
      expect(
        rows.every(
          (row) => row.findByType("td").props.style.position === "sticky",
        ),
      ).toBe(true);
      expect(rows[0].props["data-state"]).toBe(pageIndex === 0 && "selected");
    }
  });
});

type Row = { id: string; name: string };

const loadingColumns: ColumnDef<Row>[] = [
  {
    id: "select-id",
    header: () => <input aria-label="Select loaded rows" type="checkbox" />,
    cell: () => <input aria-label="Select row" type="checkbox" />,
    size: 35,
  },
  {
    accessorKey: "name",
    header: "Name",
    cell: ({ row }) => (
      <button data-testid="row-action">{row.original.name}</button>
    ),
  },
];

const ListTableFixture = ({ loading }: { loading?: boolean }) => {
  const table = useReactTable({
    columns: loadingColumns,
    data: [{ id: "1", name: "Existing row" }],
    getCoreRowModel: getCoreRowModel(),
    initialState: {
      rowSelection: { "0": true },
      columnPinning: {
        left: ["select-id"],
      },
    },
  });

  return (
    <ListTable
      columns={loadingColumns}
      isFiltered={false}
      loading={loading}
      Paginate={<button data-testid="paginator">Next page</button>}
      table={table}
      tableId={"test-list-view" as LocationKeys}
    />
  );
};

describe("ListTable loading state", () => {
  const renderTable = (loading?: boolean) =>
    renderToStaticMarkup(<ListTableFixture loading={loading} />);

  it.each([undefined, false])(
    "does not render a loading overlay when loading is %s",
    (loading) => {
      const html = renderTable(loading);

      expect(html).not.toContain("Loading...");
      expect(html).toContain('aria-busy="false"');
      expect(html).not.toContain('inert=""');
      expect(html).not.toContain("aria-hidden");
      expect(html.match(/overflow-auto/g)).toHaveLength(1);
    },
  );

  it("keeps rows and pagination mounted while the table region is busy", () => {
    const html = renderTable(true);
    const statusStart = html.indexOf('role="status"');
    const statusInnerEnd = html.indexOf("</div>", statusStart);
    const statusEnd = html.indexOf("</div>", statusInnerEnd + 6);
    const paginatorStart = html.indexOf('data-testid="paginator"');
    const scrollMarker = html.indexOf('data-testid="table-scroll-container"');
    const scrollContainerStart = html.lastIndexOf("<div", scrollMarker);
    const scrollContainerEnd = html.indexOf(">", scrollMarker);
    const staleTableStart = html.indexOf('inert="" aria-hidden="true"');
    const staleTableEnd = html.indexOf("</table>", staleTableStart);
    const rowActionStart = html.indexOf('data-testid="row-action"');

    expect(html).toContain('aria-busy="true"');
    expect(html).toMatch(
      /class="[^"]*relative[^"]*overflow-hidden[^"]*" aria-busy="true"/,
    );
    expect(html).toContain('inert="" aria-hidden="true"');
    expect(scrollMarker).toBeGreaterThan(-1);
    expect(html.slice(scrollContainerStart, scrollContainerEnd)).toContain(
      "overflow-auto",
    );
    expect(html.match(/overflow-auto/g)).toHaveLength(1);
    expect(rowActionStart).toBeGreaterThan(staleTableStart);
    expect(rowActionStart).toBeLessThan(staleTableEnd);
    expect(statusStart).toBeGreaterThan(-1);
    expect(statusStart).toBeGreaterThan(staleTableEnd);
    expect(html.slice(statusStart - 160, statusStart)).toContain(
      "absolute inset-0",
    );
    expect(html).toContain("Loading...");
    expect(html).toContain("Existing row");
    expect(paginatorStart).toBeGreaterThan(statusEnd);
  });
});

describe("ListTable semantics", () => {
  it("exposes a named scroll region and native table caption without grid semantics", () => {
    const html = renderToStaticMarkup(<ListTableFixture />);

    expect(html).toContain('role="region"');
    expect(html).toContain('aria-label="Data table"');
    expect(html).toContain('tabindex="0"');
    expect(html).toMatch(
      /<caption class="[^"]*\bsr-only\b[^"]*">Scrollable data table<\/caption>/,
    );
    expect(html).not.toContain('role="grid"');
  });

  it("describes selection as loaded-row selection and keeps pagination outside the busy surface", () => {
    const html = renderToStaticMarkup(<ListTableFixture loading />);
    const selectionStart = html.indexOf("1 of 1 loaded rows selected");
    const paginatorStart = html.indexOf('data-testid="paginator"');

    expect(selectionStart).toBeGreaterThan(-1);
    expect(html.slice(selectionStart - 300, selectionStart)).toContain(
      'aria-live="polite"',
    );
    expect(paginatorStart).toBeGreaterThan(selectionStart);
  });

  it("uses cohesive semantic surface and selected-row styling", () => {
    const html = renderToStaticMarkup(<ListTableFixture />);

    expect(html).toContain(
      "rounded-xl border border-border/80 bg-card shadow-sm",
    );
    expect(html).toContain('data-state="selected"');
    expect(html).toContain("data-[state=selected]:bg-accent");
    expect(html).toContain("position:sticky");
    expect(html).toContain(
      "bg-card group-hover:bg-muted group-data-[state=selected]:bg-accent",
    );
    expect(html).toContain("border-t border-border bg-muted/20");
  });
});
