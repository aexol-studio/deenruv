import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  type ColumnDef,
  getCoreRowModel,
  useReactTable,
} from "@tanstack/react-table";
import { describe, expect, it, vi } from "vitest";
import type { LocationKeys } from "@/types/types.js";

vi.mock("@/components", () => ({
  EmptyState: () => <div>Empty</div>,
  ListViewMarker: () => null,
  Table: ({
    containerClassName,
    containerProps,
    className,
    children,
    ...props
  }: React.ComponentProps<"table"> & {
    containerClassName?: string;
    containerProps?: React.ComponentProps<"div">;
  }) => (
    <div
      className={["relative h-full w-full overflow-auto", containerClassName]
        .filter(Boolean)
        .join(" ")}
      data-testid="table-scroll-container"
      {...containerProps}
    >
      <table className={className} {...props}>
        {children}
      </table>
    </div>
  ),
  TableBody: (props: React.ComponentProps<"tbody">) => <tbody {...props} />,
  TableCaption: (props: React.ComponentProps<"caption">) => (
    <caption {...props} />
  ),
  TableCell: (props: React.ComponentProps<"td">) => <td {...props} />,
  TableHead: (props: React.ComponentProps<"th">) => <th {...props} />,
  TableHeader: (props: React.ComponentProps<"thead">) => <thead {...props} />,
  TableLabel: "span",
  TableRow: ({
    noBorder,
    noHover,
    ...props
  }: React.ComponentProps<"tr"> & {
    noBorder?: boolean;
    noHover?: boolean;
  }) => <tr data-no-border={noBorder} data-no-hover={noHover} {...props} />,
}));

vi.mock("@/universal_components/EmptyState.js", () => ({
  EmptyState: () => <div>Empty</div>,
}));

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

vi.mock("@/lib", () => ({
  cn: (...values: Array<string | false | null | undefined>) =>
    values.filter(Boolean).join(" "),
}));

vi.mock("lucide-react", () => ({
  Loader2: () => <span data-testid="spinner" />,
}));

import { ListTable } from "./ListTable.js";

type Row = { id: string; name: string };

const columns: ColumnDef<Row>[] = [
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
    columns,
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
      columns={columns}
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
    expect(html).toContain(
      '<caption class="sr-only">Scrollable data table</caption>',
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
