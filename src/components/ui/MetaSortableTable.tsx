import { useMemo, useState } from 'react';
import { flexRender, type SortingState } from '@tanstack/react-table';
import {
  getCoreRowModel,
  getSortedRowModel,
  useLegacyTable,
  type LegacyColumnDef,
} from '@tanstack/react-table/legacy';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { GlassTooltip } from './GlassTooltip';

export interface MetaColumnHint {
  [columnId: string]: string;
}

interface MetaSortableTableProps<T extends object> {
  data: T[];
  columns: LegacyColumnDef<T, unknown>[];
  initialSort?: SortingState;
  hints?: MetaColumnHint;
  onRowClick?: (row: T) => void;
}

/**
 * Reusable sortable esports data table powered by TanStack Table v9.
 */
export function MetaSortableTable<T extends object>({
  data,
  columns,
  initialSort = [],
  hints = {},
  onRowClick,
}: MetaSortableTableProps<T>) {
  const [sorting, setSorting] = useState<SortingState>(initialSort);
  const memoData = useMemo(() => data, [data]);
  const memoCols = useMemo(() => columns, [columns]);

  const table = useLegacyTable({
    data: memoData,
    columns: memoCols,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  return (
    <div className="overflow-x-auto rounded-2xl border" style={{ borderColor: 'var(--border-subtle)' }}>
      <table className="w-full min-w-[540px] border-collapse text-left text-xs">
        <thead style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-muted)' }}>
          {table.getHeaderGroups().map((hg) => (
            <tr key={hg.id}>
              {hg.headers.map((header) => {
                const canSort = header.column.getCanSort();
                const dir = header.column.getIsSorted();
                const hint = hints[header.column.id];
                const label = header.isPlaceholder
                  ? null
                  : flexRender(header.column.columnDef.header, header.getContext());
                const btn = (
                  <button
                    type="button"
                    disabled={!canSort}
                    onClick={header.column.getToggleSortingHandler()}
                    className={`inline-flex items-center gap-1 whitespace-nowrap font-semibold ${
                      canSort ? 'cursor-pointer hover:text-[var(--text-primary)]' : 'cursor-default'
                    }`}
                  >
                    <span>{label}</span>
                    {canSort && (
                      dir === 'asc'
                        ? <ArrowUp className="h-3 w-3 text-[var(--accent-text)]" />
                        : dir === 'desc'
                          ? <ArrowDown className="h-3 w-3 text-[var(--accent-text)]" />
                          : <ArrowUpDown className="h-3 w-3 opacity-40" />
                    )}
                  </button>
                );
                return (
                  <th key={header.id} className="px-3 py-2.5">
                    {hint ? <GlassTooltip content={hint}>{btn}</GlassTooltip> : btn}
                  </th>
                );
              })}
            </tr>
          ))}
        </thead>
        <tbody className="divide-y divide-[var(--border-subtle)]">
          {table.getRowModel().rows.map((row) => (
            <tr
              key={row.id}
              onClick={onRowClick ? () => onRowClick(row.original) : undefined}
              className={`transition-colors hover:bg-[var(--bg-hover)] ${onRowClick ? 'cursor-pointer' : ''}`}
              style={{ color: 'var(--text-secondary)' }}
            >
              {row.getVisibleCells().map((cell) => (
                <td key={cell.id} className="px-3 py-2 tabular-nums">
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
