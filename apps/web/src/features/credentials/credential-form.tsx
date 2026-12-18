import { useId, useRef, useState, type FormEvent } from 'react';
import { credentialTypes, getCredentialType } from '@flowforge/nodes';
import type { CredentialDto } from '@flowforge/shared-types';
import { Field, actionClass, controlClass } from '@/components/common/forms';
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
  const errorRef = useRef<HTMLParagraphElement>(null);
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
    <dialog
      ref={(element) => {
        if (element && !element.open) element.showModal();
      }}
      aria-labelledby={titleId}
      onClose={onClose}
      className="w-[min(35rem,calc(100vw-2rem))] max-h-[85vh] overflow-y-auto rounded-lg border bg-card p-6 text-card-foreground shadow-xl"
    >
      <h1 id={titleId} className="mb-4 text-xl font-semibold">
        {credential ? `Edit ${credential.name}` : 'Add credential'}
      </h1>
      <form method="post" onSubmit={(event) => void submit(event)} className="space-y-4">
        {!credential && (
          <div className="space-y-1.5">
            <label htmlFor={titleId + '-type'} className="block text-sm font-medium">
              Type *
            </label>
            <select
              id={titleId + '-type'}
              className={controlClass}
              value={type}
              onChange={(event) => setType(event.target.value)}
            >
              {credentialTypes.map((item) => (
                <option key={item.type} value={item.type}>
                  {item.displayName}
                </option>
              ))}
            </select>
            <p className="text-sm text-muted-foreground">{definition?.description}</p>
          </div>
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
            <div key={field.name} className="space-y-1.5">
              <label htmlFor={`${titleId}-${field.name}`} className="block text-sm font-medium">
                {field.label}
              </label>
              <select id={`${titleId}-${field.name}`} name={field.name} className={controlClass}>
                <option value="">Unchanged</option>
                <option value="true">On</option>
                <option value="false">Off</option>
              </select>
            </div>
          ) : field.kind === 'boolean' ? (
            <label key={field.name} className="flex min-h-12 items-center gap-2">
              <input
                type="checkbox"
                name={field.name}
                className="size-5 accent-primary"
                defaultChecked={false}
              />
              {field.label}
              {field.description && (
                <span className="text-sm text-muted-foreground">{field.description}</span>
              )}
            </label>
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
        {credential && (
          <p className="text-sm text-muted-foreground">
            Stored values are not shown. Fill in only the fields you want to change.
          </p>
        )}
        {error && (
          <p ref={errorRef} tabIndex={-1} role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex gap-3">
          <button type="submit" className={actionClass} disabled={pending}>
            {pending ? 'Saving…' : 'Save'}
          </button>
          <button
            type="button"
            className="min-h-12 rounded-md border px-4"
            onClick={(event) => event.currentTarget.closest('dialog')?.close()}
          >
            Cancel
          </button>
        </div>
      </form>
    </dialog>
  );
}
