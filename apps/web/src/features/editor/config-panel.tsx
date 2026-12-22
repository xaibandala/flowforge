import { useId, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { Controller, useForm, useWatch, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { getNodeDefinition } from '@flowforge/nodes';
import type { ValidationIssue, WorkflowGraph } from '@flowforge/shared-types';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import FormControlLabel from '@mui/material/FormControlLabel';
import MenuItem from '@mui/material/MenuItem';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { CronPreview, TIME_ZONES } from './cron-preview';

type GraphNode = WorkflowGraph['nodes'][number];

/** `config.url.0` → `url`; issues without a config path belong to the whole node. */
function fieldKeyOf(issue: ValidationIssue): string | undefined {
  return issue.path?.startsWith('config.') ? issue.path.split('.')[1] : undefined;
}

function makeSchema(
  fields: NonNullable<ReturnType<typeof getNodeDefinition>>['fields'],
  definition: NonNullable<ReturnType<typeof getNodeDefinition>>,
) {
  const shape: Record<string, z.ZodType> = {};
  for (const field of fields) {
    if (field.kind === 'json')
      shape[field.key] = z.string().transform((value, context) => {
        try {
          return JSON.parse(value) as unknown;
        } catch {
          context.addIssue({ code: 'custom', message: 'Enter valid JSON.' });
          return z.NEVER;
        }
      });
    else if (field.kind === 'number') shape[field.key] = z.number();
    else if (field.kind === 'checkbox') shape[field.key] = z.boolean();
    else shape[field.key] = z.string();
  }
  return z.object(shape).superRefine((value, context) => {
    const checked = definition.configSchema.safeParse(value);
    if (!checked.success)
      for (const issue of checked.error.issues)
        context.addIssue({ code: 'custom', path: issue.path, message: issue.message });
  });
}

export function ConfigPanel({
  node,
  issues = [],
  onRename,
  onConfig,
  onDelete,
}: {
  node: GraphNode;
  /** Validation issues for this node; config issues are shown under their field. */
  issues?: readonly ValidationIssue[];
  onRename: (name: string) => boolean;
  onConfig: (config: Record<string, unknown>) => void;
  onDelete: () => void;
}) {
  const definition = getNodeDefinition(node.type);
  const isSchedule = definition?.type === 'scheduleTrigger';
  const formId = useId();
  const [name, setName] = useState(node.name);
  const [nameError, setNameError] = useState('');
  const [message, setMessage] = useState('');
  const fields = definition?.fields ?? [];
  const defaults = Object.fromEntries(
    fields.map((field) => [
      field.key,
      field.kind === 'json'
        ? JSON.stringify(node.config[field.key] ?? null, null, 2)
        : (node.config[field.key] ?? (field.kind === 'checkbox' ? false : '')),
    ]),
  );
  const schema = definition ? makeSchema(fields, definition) : z.object({});
  // The field keys come from the runtime node registry, so RHF cannot infer a static object shape.
  const {
    register,
    handleSubmit,
    control: formControl,
    formState: { errors, isSubmitting },
  } = useForm<Record<string, unknown>>({
    resolver: zodResolver(schema) as unknown as Resolver<Record<string, unknown>>,
    defaultValues: defaults,
  });
  const scheduleValues = useWatch({ control: formControl, name: ['cron', 'timezone'] });

  if (!definition)
    return (
      <Paper component="aside" variant="outlined" sx={{ p: 2 }}>
        <Typography variant="h3" component="h2">
          Unknown node type
        </Typography>
        <Typography variant="body2">{node.type}</Typography>
      </Paper>
    );

  return (
    <Paper component="aside" variant="outlined" aria-label="Node configuration" sx={{ p: 2 }}>
      <Stack spacing={2.5}>
        <Box>
          <Typography variant="h2">{definition.displayName}</Typography>
          <Typography variant="body2" color="text.secondary">
            {definition.description}
          </Typography>
        </Box>
        {issues.some((issue) => !fieldKeyOf(issue)) && (
          <Box
            component="ul"
            aria-label="Node problems"
            sx={{ m: 0, p: 0, listStyle: 'none', typography: 'body2' }}
          >
            {issues
              .filter((issue) => !fieldKeyOf(issue))
              .map((issue, index) => (
                <Box
                  component="li"
                  key={index}
                  sx={{ color: issue.severity === 'error' ? 'error.main' : 'text.secondary' }}
                >
                  {issue.severity === 'error' ? 'Error: ' : 'Warning: '}
                  {issue.message}
                </Box>
              ))}
          </Box>
        )}
        <Stack
          component="form"
          action="#"
          method="post"
          aria-label="Rename node"
          spacing={1}
          sx={{ alignItems: 'flex-start' }}
          onSubmit={(event) => {
            event.preventDefault();
            if (onRename(name)) setNameError('');
            else setNameError('Use a unique node name between 1 and 150 characters.');
          }}
        >
          <TextField
            id={formId + '-name'}
            name="nodeName"
            label="Node name"
            value={name}
            required
            error={!!nameError}
            onChange={(event) => setName(event.target.value)}
            slotProps={{ htmlInput: { maxLength: 150 } }}
          />
          {nameError && (
            <Typography role="alert" variant="body2" color="error">
              {nameError}
            </Typography>
          )}
          <Button type="submit" variant="outlined">
            Rename node
          </Button>
        </Stack>
        {!!fields.length && (
          <Stack
            component="form"
            action="#"
            method="post"
            aria-label="Configure node"
            spacing={2}
            sx={{ alignItems: 'flex-start' }}
            onSubmit={handleSubmit((value) => {
              const parsed = definition.configSchema.parse(value) as Record<string, unknown>;
              onConfig(parsed);
              setMessage('Node configuration saved to the draft.');
            })}
          >
            {fields.map((field) => {
              const id = formId + '-' + field.key;
              const saved = issues.find((issue) => fieldKeyOf(issue) === field.key)?.message;
              // Form errors (unapplied input) win over issues in the saved draft.
              const error = errors[field.key]?.message ?? saved;
              const hint = field.description && (
                <Typography id={id + '-hint'} variant="body2" color="text.secondary">
                  {field.description}
                </Typography>
              );
              let control: ReactNode;
              if (field.kind === 'checkbox')
                control = (
                  <Controller
                    name={field.key}
                    control={formControl}
                    render={({ field: { value, onChange, onBlur, ref, name: fieldName } }) => (
                      <FormControlLabel
                        label={field.label}
                        control={
                          <Checkbox
                            id={id}
                            name={fieldName}
                            checked={!!value}
                            onBlur={onBlur}
                            onChange={(event) => onChange(event.target.checked)}
                            slotProps={{
                              input: {
                                ref,
                                'aria-invalid': !!error,
                                'aria-describedby': field.description ? id + '-hint' : undefined,
                              } as InputHTMLAttributes<HTMLInputElement> & { ref: typeof ref },
                            }}
                          />
                        }
                      />
                    )}
                  />
                );
              else if (field.kind === 'select')
                control = (
                  <Controller
                    name={field.key}
                    control={formControl}
                    render={({ field: { value, onChange, onBlur, ref, name: fieldName } }) => (
                      <TextField
                        select
                        id={id}
                        label={field.label}
                        name={fieldName}
                        inputRef={ref}
                        value={value ?? ''}
                        onBlur={onBlur}
                        onChange={onChange}
                        error={!!error}
                        helperText={field.description}
                        slotProps={{
                          inputLabel: { shrink: true },
                          formHelperText: { id: id + '-hint' },
                        }}
                      >
                        {field.options?.map((option) => (
                          <MenuItem key={option.value} value={option.value}>
                            {option.label}
                          </MenuItem>
                        ))}
                      </TextField>
                    )}
                  />
                );
              else {
                const { ref, ...registered } = register(
                  field.key,
                  field.kind === 'number' ? { valueAsNumber: true } : {},
                );
                const multiline = field.kind === 'textarea' || field.kind === 'json';
                control = (
                  <TextField
                    id={id}
                    label={field.label}
                    type={field.kind === 'number' ? 'number' : 'text'}
                    {...registered}
                    inputRef={ref}
                    error={!!error}
                    helperText={field.description}
                    multiline={multiline}
                    minRows={multiline ? (field.kind === 'json' ? 6 : 3) : undefined}
                    sx={multiline ? { '& textarea': { fontFamily: 'monospace' } } : undefined}
                    slotProps={{
                      inputLabel: { shrink: true },
                      formHelperText: { id: id + '-hint' },
                      htmlInput: {
                        list:
                          isSchedule && field.key === 'timezone' ? formId + '-zones' : undefined,
                      },
                    }}
                  />
                );
              }
              return (
                <Stack key={field.key} spacing={0.75} sx={{ width: '100%' }}>
                  {control}
                  {field.kind === 'checkbox' && hint}
                  {error && (
                    <Typography role="alert" variant="body2" color="error">
                      {String(error)}
                    </Typography>
                  )}
                </Stack>
              );
            })}
            {isSchedule && (
              <>
                <datalist id={formId + '-zones'}>
                  {TIME_ZONES.map((zone) => (
                    <option key={zone} value={zone} />
                  ))}
                </datalist>
                <Box sx={{ width: '100%' }}>
                  <CronPreview
                    cron={String(scheduleValues[0] ?? '')}
                    timezone={String(scheduleValues[1] ?? '')}
                  />
                </Box>
              </>
            )}
            <Typography role="status" variant="body2">
              {message}
            </Typography>
            <Button type="submit" variant="contained" disabled={isSubmitting}>
              Apply configuration
            </Button>
          </Stack>
        )}
        <Box>
          <Button variant="outlined" color="error" onClick={onDelete}>
            Delete node
          </Button>
        </Box>
      </Stack>
    </Paper>
  );
}
