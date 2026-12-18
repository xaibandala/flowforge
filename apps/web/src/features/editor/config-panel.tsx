import { useId, useState } from 'react';
import { useForm, useWatch, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { getNodeDefinition } from '@flowforge/nodes';
import type { ValidationIssue, WorkflowGraph } from '@flowforge/shared-types';
import { actionClass, controlClass } from '@/components/common/forms';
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
    control,
    formState: { errors, isSubmitting },
  } = useForm<Record<string, unknown>>({
    resolver: zodResolver(schema) as unknown as Resolver<Record<string, unknown>>,
    defaultValues: defaults,
  });
  const scheduleValues = useWatch({ control, name: ['cron', 'timezone'] });

  if (!definition)
    return (
      <aside className="rounded-lg border bg-card p-4">
        <h2 className="font-semibold">Unknown node type</h2>
        <p>{node.type}</p>
      </aside>
    );

  return (
    <aside aria-label="Node configuration" className="space-y-5 rounded-lg border bg-card p-4">
      <div>
        <h2 className="text-lg font-semibold">{definition.displayName}</h2>
        <p className="text-sm text-muted-foreground">{definition.description}</p>
      </div>
      {issues.some((issue) => !fieldKeyOf(issue)) && (
        <ul aria-label="Node problems" className="space-y-1 text-sm">
          {issues
            .filter((issue) => !fieldKeyOf(issue))
            .map((issue, index) => (
              <li
                key={index}
                className={
                  issue.severity === 'error' ? 'text-destructive' : 'text-muted-foreground'
                }
              >
                {issue.severity === 'error' ? 'Error: ' : 'Warning: '}
                {issue.message}
              </li>
            ))}
        </ul>
      )}
      <form
        action="#"
        method="post"
        aria-label="Rename node"
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (onRename(name)) setNameError('');
          else setNameError('Use a unique node name between 1 and 150 characters.');
        }}
      >
        <label htmlFor={formId + '-name'} className="block text-sm font-medium">
          Node name
        </label>
        <input
          id={formId + '-name'}
          name="nodeName"
          className={controlClass}
          value={name}
          maxLength={150}
          required
          onChange={(event) => setName(event.target.value)}
        />
        {nameError && (
          <p role="alert" className="text-sm text-destructive">
            {nameError}
          </p>
        )}
        <button type="submit" className="min-h-12 rounded border px-3">
          Rename node
        </button>
      </form>
      {!!fields.length && (
        <form
          action="#"
          method="post"
          aria-label="Configure node"
          className="space-y-4"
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
            return (
              <div key={field.key} className="space-y-1.5">
                <label htmlFor={id} className="block text-sm font-medium">
                  {field.label}
                </label>
                {field.description && (
                  <p id={id + '-hint'} className="text-sm text-muted-foreground">
                    {field.description}
                  </p>
                )}
                {field.kind === 'checkbox' ? (
                  <input
                    id={id}
                    type="checkbox"
                    {...register(field.key)}
                    aria-invalid={!!error}
                    className="size-5 accent-primary"
                  />
                ) : field.kind === 'select' ? (
                  <select
                    id={id}
                    {...register(field.key)}
                    aria-invalid={!!error}
                    className={controlClass}
                  >
                    {field.options?.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                ) : field.kind === 'textarea' || field.kind === 'json' ? (
                  <textarea
                    id={id}
                    {...register(field.key)}
                    aria-invalid={!!error}
                    aria-describedby={field.description ? id + '-hint' : undefined}
                    rows={field.kind === 'json' ? 6 : 3}
                    className={controlClass + ' min-h-28 py-3 font-mono'}
                  />
                ) : (
                  <input
                    id={id}
                    type={field.kind === 'number' ? 'number' : 'text'}
                    {...register(field.key, field.kind === 'number' ? { valueAsNumber: true } : {})}
                    aria-invalid={!!error}
                    aria-describedby={field.description ? id + '-hint' : undefined}
                    list={isSchedule && field.key === 'timezone' ? formId + '-zones' : undefined}
                    className={controlClass}
                  />
                )}
                {error && (
                  <p role="alert" className="text-sm text-destructive">
                    {String(error)}
                  </p>
                )}
              </div>
            );
          })}
          {isSchedule && (
            <>
              <datalist id={formId + '-zones'}>
                {TIME_ZONES.map((zone) => (
                  <option key={zone} value={zone} />
                ))}
              </datalist>
              <CronPreview
                cron={String(scheduleValues[0] ?? '')}
                timezone={String(scheduleValues[1] ?? '')}
              />
            </>
          )}
          <p role="status" className="text-sm">
            {message}
          </p>
          <button type="submit" disabled={isSubmitting} className={actionClass}>
            Apply configuration
          </button>
        </form>
      )}
      <button
        type="button"
        className="min-h-12 rounded border border-destructive px-3 text-destructive"
        onClick={onDelete}
      >
        Delete node
      </button>
    </aside>
  );
}
