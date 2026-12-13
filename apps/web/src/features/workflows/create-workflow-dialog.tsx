import { useId, useRef, useState, type FormEvent } from 'react';
import { Field, actionClass } from '@/components/common/forms';
import { api } from '@/lib/api';
import type { Tag, Workflow } from './types';

export function CreateWorkflowDialog({
  base,
  tags,
  onCreated,
}: {
  base: string;
  tags: Tag[];
  onCreated: (id: string) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const titleId = useId();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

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
      dialog.current?.close();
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
      <button type="button" className={actionClass} onClick={() => dialog.current?.showModal()}>
        Create workflow
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        onClose={() => setError('')}
        className="workflow-dialog w-[min(35rem,calc(100vw-2rem))] max-h-[85vh] overflow-y-auto rounded-lg border bg-card p-6 text-card-foreground shadow-xl"
      >
        <h1 id={titleId} className="mb-4 text-xl font-semibold">
          Create workflow
        </h1>
        <form
          action={'/api/v1' + base + '/workflows'}
          method="post"
          onSubmit={(event) => void submit(event)}
          className="space-y-4"
        >
          <Field label="Workflow name" name="name" required maxLength={150} autoFocus />
          <Field label="Description" name="description" maxLength={1000} />
          {!!tags.length && (
            <fieldset className="space-y-2">
              <legend className="font-medium">Tags</legend>
              <div className="flex flex-wrap gap-3">
                {tags.map((tag) => (
                  <label key={tag.id} className="inline-flex min-h-12 items-center gap-2">
                    <input
                      type="checkbox"
                      name="tagIds"
                      value={tag.id}
                      className="size-5 accent-primary"
                    />
                    {tag.name}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {error && (
            <p ref={errorRef} tabIndex={-1} role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-3">
            <button
              type="button"
              className="min-h-12 rounded border px-4"
              disabled={pending}
              onClick={() => dialog.current?.close()}
            >
              Cancel
            </button>
            <button type="submit" className={actionClass} disabled={pending}>
              {pending ? 'Creating...' : 'Create workflow'}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
