import { useId, useRef, useState, type FormEvent } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import FormControlLabel from '@mui/material/FormControlLabel';
import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { credentialTypes, getCredentialType } from '@flowforge/nodes';
import type { CredentialDto } from '@flowforge/shared-types';
import { Field } from '@/components/common/forms';
import { api } from '@/lib/api';

/**
 * Builds the C2/C4 body from the form. Stored values are never sent back (C3), so while
 * editing a field left empty keeps its value and only typed fields are sent.
 */
export function credentialBody(
  type: string,
  form: FormData,
  editing: boolean,
): { name: string; data: Record<string, string | boolean> } {
  const definition = getCredentialType(type);
  const data: Record<string, string | boolean> = {};
  for (const field of definition?.fields ?? []) {
    const value = String(form.get(field.name) ?? '');
    if (field.kind === 'boolean') {
      if (editing) {
        if (value) data[field.name] = value === 'true';
      } else data[field.name] = value === 'on';
      continue;
    }
    if (editing && value === '') continue;
    data[field.name] = value;
  }
  return { name: String(form.get('name') ?? '').trim(), data };
}

/** Create or edit dialog; values of secret fields are never shown, only whether they are set. */
export function CredentialDialog({
  base,
  credential,
  onDone,
  onClose,
}: {
  base: string;
  /** With details (C3) when editing; absent to create. */
  credential?: CredentialDto;
  onDone: (message: string) => Promise<void>;
  onClose: () => void;
}) {
  const titleId = useId();
  const errorRef = useRef<HTMLDivElement>(null);
  const [type, setType] = useState(credential?.type ?? credentialTypes[0]!.type);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const definition = getCredentialType(type);
  const isSet = new Map(credential?.fields?.map((field) => [field.name, field.isSet]));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const body = credentialBody(type, new FormData(event.currentTarget), !!credential);
    setPending(true);
    setError('');
    try {
      if (credential) await api(`${base}/credentials/${credential.id}`, { method: 'PATCH', body });
      else await api(`${base}/credentials`, { method: 'POST', body: { ...body, type } });
      await onDone(credential ? 'Credential saved.' : 'Credential created.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save the credential.');
      requestAnimationFrame(() => errorRef.current?.focus());
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open onClose={onClose} aria-labelledby={titleId} fullWidth maxWidth="sm">
      <Box sx={{ px: 3, py: 2, borderBottom: 1, borderColor: 'divider' }}>
        <Typography id={titleId} variant="h2" component="h1">
          {credential ? `Edit ${credential.name}` : 'Add credential'}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {credential
            ? 'Stored values are not shown. Fill in only the fields you want to change.'
            : 'Values are encrypted and never shown again after saving.'}
        </Typography>
      </Box>
      <Box
        component="form"
        method="post"
        onSubmit={(event: FormEvent<HTMLFormElement>) => void submit(event)}
        sx={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 }}
      >
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, py: 2.5 }}>
          {!credential && (
            <TextField
              select
              id={titleId + '-type'}
              label="Type"
              required
              value={type}
              onChange={(event) => setType(event.target.value)}
              helperText={definition?.description}
            >
              {credentialTypes.map((item) => (
                <MenuItem key={item.type} value={item.type}>
                  {item.displayName}
                </MenuItem>
              ))}
            </TextField>
          )}
          <Field
            label="Name"
            name="name"
            required
            maxLength={100}
            defaultValue={credential?.name}
            autoFocus
          />
          {definition?.fields.map((field) =>
            field.kind === 'boolean' && credential ? (
              <TextField
                select
                key={field.name}
                id={`${titleId}-${field.name}`}
                label={field.label}
                name={field.name}
                defaultValue=""
                slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
              >
                <MenuItem value="">Unchanged</MenuItem>
                <MenuItem value="true">On</MenuItem>
                <MenuItem value="false">Off</MenuItem>
              </TextField>
            ) : field.kind === 'boolean' ? (
              <FormControlLabel
                key={field.name}
                sx={{ m: 0, alignItems: 'center' }}
                control={<Checkbox size="small" name={field.name} defaultChecked={false} />}
                label={
                  <Typography component="span" variant="body2" sx={{ fontWeight: 500 }}>
                    {field.label}
                    {field.description && (
                      <Typography
                        component="span"
                        variant="body2"
                        color="text.secondary"
                        sx={{ ml: 1 }}
                      >
                        {field.description}
                      </Typography>
                    )}
                  </Typography>
                }
              />
            ) : (
              <Field
                key={field.name}
                label={field.label}
                name={field.name}
                type={field.secret ? 'password' : field.kind === 'number' ? 'number' : 'text'}
                autoComplete={field.secret ? 'new-password' : 'off'}
                // Editing: a field keeps its stored value unless a new one is typed.
                required={field.required && !(credential && isSet.get(field.name))}
                placeholder={credential && isSet.get(field.name) ? 'Unchanged' : undefined}
                hint={field.description}
              />
            ),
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
          <Button type="button" variant="outlined" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="contained" disabled={pending}>
            {pending ? 'Saving…' : 'Save'}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
