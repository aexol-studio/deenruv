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
    className,
    children,
    ...props
  }: React.ComponentProps<"table"> & { containerClassName?: string }) => (
    <div
      className={["relative h-full w-full overflow-auto", containerClassName]
        .filter(Boolean)
        .join(" ")}
      data-testid="table-scroll-container"
    >
      <table className={className} {...props}>
        {children}
      </table>
    </div>
  ),
  TableBody: (props: React.ComponentProps<"tbody">) => <tbody {...props} />,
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
    t: (key: string) => (key === "loading" ? "Loading..." : key),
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

      expect(html).not.toContain('role="status"');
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
