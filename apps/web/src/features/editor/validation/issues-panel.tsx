import Box from '@mui/material/Box';
import ButtonBase from '@mui/material/ButtonBase';
import Paper from '@mui/material/Paper';
import Typography from '@mui/material/Typography';
import type { ValidationIssue, WorkflowGraph } from '@flowforge/shared-types';
import { useEditorStore } from '../editor-store';

const rowSx = {
  display: 'block',
  width: '100%',
  minHeight: 44,
  px: 1,
  py: 0.75,
  borderRadius: 1,
  textAlign: 'left',
  typography: 'body2',
} as const;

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
    <Paper component="section" variant="outlined" aria-labelledby="issues-heading" sx={{ p: 2 }}>
      <Typography id="issues-heading" variant="h3" component="h2">
        {issues.length
          ? `Problems: ${errors} ${errors === 1 ? 'error' : 'errors'}, ${warnings} ${warnings === 1 ? 'warning' : 'warnings'}`
          : 'No problems found. Ready to publish.'}
      </Typography>
      {!!issues.length && (
        <Box component="ul" sx={{ mt: 1.5, mb: 0, p: 0, listStyle: 'none' }}>
          {issues.map((issue, index) => {
            const name = nodeName(issue.nodeId);
            const tone = issue.severity === 'error' ? 'error' : 'warning';
            const content = (
              <>
                <Box
                  component="span"
                  sx={{
                    mr: 1,
                    display: 'inline-block',
                    px: 0.75,
                    borderRadius: 0.5,
                    fontSize: '0.75rem',
                    fontWeight: 600,
                    textTransform: 'uppercase',
                    bgcolor: `${tone}.main`,
                    color: `${tone}.contrastText`,
                  }}
                >
                  {issue.severity}
                </Box>
                {name && (
                  <Box component="span" sx={{ fontWeight: 500 }}>
                    {name}:{' '}
                  </Box>
                )}
                {issue.message}
                <Box
                  component="span"
                  sx={{
                    ml: 1,
                    fontFamily: 'monospace',
                    fontSize: '0.75rem',
                    color: 'text.secondary',
                  }}
                >
                  {issue.code}
                </Box>
              </>
            );
            return (
              <li key={`${issue.code}-${issue.nodeId ?? issue.edgeId ?? ''}-${index}`}>
                {issue.nodeId && name ? (
                  <ButtonBase
                    sx={{
                      ...rowSx,
                      '&:hover': { bgcolor: 'action.hover' },
                      '&.Mui-focusVisible': { outline: '2px solid', outlineColor: 'primary.main' },
                    }}
                    onClick={() => useEditorStore.getState().focusNode(issue.nodeId!)}
                  >
                    {content}
                  </ButtonBase>
                ) : (
                  <Box component="p" sx={{ ...rowSx, m: 0 }}>
                    {content}
                  </Box>
                )}
              </li>
            );
          })}
        </Box>
      )}
    </Paper>
  );
}
