import type { ValidationIssue, WorkflowGraph } from '@flowforge/shared-types';
import { useEditorStore } from '../editor-store';

/** Lists validation issues under the canvas. Clicking one selects and centers its node. */
export function IssuesPanel({
  issues,
  graph,
}: {
  issues: readonly ValidationIssue[];
  graph: WorkflowGraph;
}) {
  const errors = issues.filter((issue) => issue.severity === 'error').length;
  const warnings = issues.length - errors;
  const nodeName = (id?: string) => graph.nodes.find((node) => node.id === id)?.name;

  return (
    <section aria-labelledby="issues-heading" className="rounded-lg border bg-card p-4">
      <h2 id="issues-heading" className="font-semibold">
        {issues.length
          ? `Problems: ${errors} ${errors === 1 ? 'error' : 'errors'}, ${warnings} ${warnings === 1 ? 'warning' : 'warnings'}`
          : 'No problems found. Ready to publish.'}
      </h2>
      {!!issues.length && (
        <ul className="mt-3 space-y-1">
          {issues.map((issue, index) => {
            const name = nodeName(issue.nodeId);
            const content = (
              <>
                <span
                  className={
                    'mr-2 inline-block rounded px-1.5 text-xs font-semibold uppercase ' +
                    (issue.severity === 'error'
                      ? 'bg-destructive text-white'
                      : 'bg-amber-200 text-amber-950 dark:bg-amber-800 dark:text-amber-50')
                  }
                >
                  {issue.severity}
                </span>
                {name && <span className="font-medium">{name}: </span>}
                {issue.message}
                <span className="ml-2 font-mono text-xs text-muted-foreground">{issue.code}</span>
              </>
            );
            return (
              <li key={`${issue.code}-${issue.nodeId ?? issue.edgeId ?? ''}-${index}`}>
                {issue.nodeId && name ? (
                  <button
                    type="button"
                    className="min-h-11 w-full rounded px-2 py-1.5 text-left text-sm hover:bg-accent"
                    onClick={() => useEditorStore.getState().focusNode(issue.nodeId!)}
                  >
                    {content}
                  </button>
                ) : (
                  <p className="px-2 py-1.5 text-sm">{content}</p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
