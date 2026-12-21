import { useId, useRef, useState, type FormEvent } from 'react';
import { Plus } from 'lucide-react';
import { Field, actionClass } from '@/components/common/forms';
import { Button } from '@/components/ui/button';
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
        <Plus className="size-4" aria-hidden />
        Create workflow
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        onClose={() => setError('')}
        className="app-dialog rounded-xl border bg-card text-card-foreground shadow-2xl"
      >
        <header className="border-b px-6 py-4">
          <h1 id={titleId} className="text-lg font-semibold">
            Create workflow
          </h1>
          <p className="text-sm text-muted-foreground">
            Start with a name. You can add nodes in the editor next.
          </p>
        </header>
        <form
          action={'/api/v1' + base + '/workflows'}
          method="post"
          onSubmit={(event) => void submit(event)}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">
            <Field label="Workflow name" name="name" required maxLength={150} autoFocus />
            <Field label="Description" name="description" maxLength={1000} />
            {!!tags.length && (
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">Tags</legend>
                <div className="flex flex-wrap gap-2">
                  {tags.map((tag) => (
                    <label
                      key={tag.id}
                      className="inline-flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-sm has-checked:border-primary has-checked:bg-accent"
                    >
                      <input
                        type="checkbox"
                        name="tagIds"
                        value={tag.id}
                        className="size-4 accent-primary"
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
          </div>
          <footer className="flex flex-wrap justify-end gap-2 border-t bg-muted/40 px-6 py-4">
            <Button
              type="button"
              variant="outline"
              className="h-10"
              disabled={pending}
              onClick={() => dialog.current?.close()}
            >
              Cancel
            </Button>
            <button type="submit" className={actionClass} disabled={pending}>
              {pending ? 'Creating...' : 'Create workflow'}
            </button>
          </footer>
        </form>
      </dialog>
    </>
  );
}
