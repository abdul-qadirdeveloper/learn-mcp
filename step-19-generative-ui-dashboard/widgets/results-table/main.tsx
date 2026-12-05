import "../shared/base.css";
import { Card, DataTable, Notice, mountWidget, pendingView, type Column } from "../shared/components";
import { formatCount, type ValueKind } from "../shared/format";
import { useStockroomApp } from "../shared/use-stockroom-app";

/**
 * TABLE widget (results, step 19): any small table of answers, such as
 * answer_business_question's revenue by category or a customer's order
 * history. One generic table for every question: the tool says what each
 * column is (columns), so the widget needs no code per question.
 */

type Cell = string | number | null;
type ResultColumn = { name: string; label: string; kind: ValueKind };
// answer_business_question's structuredContent (its outputSchema).
type Results = {
  question: string;
  description: string;
  columns?: ResultColumn[];
  rows: Record<string, Cell>[];
};

/** Columns from the tool, or (for an older result without them) guessed from the first row. */
function columnsOf(results: Results): ResultColumn[] {
  if (results.columns?.length) return results.columns;
  const first = results.rows[0] ?? {};
  return Object.entries(first).map(([name, value]) => ({
    name,
    label: name.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()),
    kind: typeof value === "number" ? "number" : "text",
  }));
}

function ResultsTable() {
  const { data, error } = useStockroomApp<Results>("Stockroom ResultsTable");
  const pending = pendingView(error, data, "Loading the answer…");
  if (pending || !data) return pending;

  if (data.rows.length === 0) {
    return (
      <Card title={data.description}>
        <Notice tone="empty">Nothing to show for this question yet.</Notice>
      </Card>
    );
  }

  const columns: Column<Record<string, Cell>>[] = columnsOf(data).map((c) => ({ key: c.name, label: c.label, kind: c.kind }));
  return (
    <Card flush label="Results" title={data.description}>
      <DataTable
        columns={columns}
        rows={data.rows}
        rowKey={(_row, i) => String(i)}
        caption={`${formatCount(data.rows.length)} ${data.rows.length === 1 ? "row" : "rows"}`}
      />
    </Card>
  );
}

mountWidget(ResultsTable);
