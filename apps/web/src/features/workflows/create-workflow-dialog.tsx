import { useId, useRef, useState, type FormEvent } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import FormControl from '@mui/material/FormControl';
import FormControlLabel from '@mui/material/FormControlLabel';
import FormGroup from '@mui/material/FormGroup';
import FormLabel from '@mui/material/FormLabel';
import Typography from '@mui/material/Typography';
import { Plus } from 'lucide-react';
import { Field } from '@/components/common/forms';
import { api } from '@/lib/api';
import type { Tag, Workflow } from './types';

/** A pill-shaped checkbox label; highlighted while checked. */
export const tagOptionSx = {
  m: 0,
  pr: 1.5,
  border: 1,
  borderColor: 'divider',
  borderRadius: 999,
  '& .MuiFormControlLabel-label': { fontSize: '0.875rem' },
  '&:has(input:checked)': { borderColor: 'primary.main', bgcolor: 'action.selected' },
} as const;

export function CreateWorkflowDialog({
  base,
  tags,
  onCreated,
}: {
  base: string;
  tags: Tag[];
  onCreated: (id: string) => Promise<void>;
}) {
  const errorRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  function close() {
    setOpen(false);
    setError('');
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    setPending(true);
    setError('');
    try {
      const result = await api<{ data: Workflow }>(base + '/workflows', {
        method: 'POST',
        body: {
          name: data.get('name'),
          description: data.get('description') || null,
          tagIds: data.getAll('tagIds'),
        },
      });
      form.reset();
      close();
      await onCreated(result.data.id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not create workflow.');
      requestAnimationFrame(() => errorRef.current?.focus());
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <Button
        variant="contained"
        startIcon={<Plus size={16} aria-hidden />}
        onClick={() => setOpen(true)}
      >
        Create workflow
      </Button>
      <Dialog open={open} onClose={close} aria-labelledby={titleId} fullWidth maxWidth="sm">
        <Box sx={{ px: 3, py: 2, borderBottom: 1, borderColor: 'divider' }}>
          <Typography id={titleId} variant="h2" component="h1">
            Create workflow
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Start with a name. You can add nodes in the editor next.
          </Typography>
        </Box>
        <Box
          component="form"
          action={'/api/v1' + base + '/workflows'}
          method="post"
          onSubmit={(event: FormEvent<HTMLFormElement>) => void submit(event)}
          sx={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 }}
        >
          <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, py: 2.5 }}>
            <Field label="Workflow name" name="name" required maxLength={150} autoFocus />
            <Field label="Description" name="description" maxLength={1000} />
            {!!tags.length && (
              <FormControl component="fieldset">
                <FormLabel component="legend" sx={{ mb: 1, typography: 'body2', fontWeight: 500 }}>
                  Tags
                </FormLabel>
                <FormGroup row sx={{ gap: 1 }}>
                  {tags.map((tag) => (
                    <FormControlLabel
                      key={tag.id}
                      sx={tagOptionSx}
                      control={<Checkbox size="small" name="tagIds" value={tag.id} />}
                      label={tag.name}
                    />
                  ))}
                </FormGroup>
              </FormControl>
            )}
            {error && (
              <Alert ref={errorRef} tabIndex={-1} severity="error">
                {error}
              </Alert>
            )}
          </DialogContent>
          <DialogActions
            sx={{ px: 3, py: 2, borderTop: 1, borderColor: 'divider', bgcolor: 'action.hover' }}
          >
            <Button type="button" variant="outlined" disabled={pending} onClick={close}>
              Cancel
            </Button>
            <Button type="submit" variant="contained" disabled={pending}>
              {pending ? 'Creating...' : 'Create workflow'}
            </Button>
          </DialogActions>
        </Box>
      </Dialog>
    </>
  );
}
