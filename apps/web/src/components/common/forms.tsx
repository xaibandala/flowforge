import {
  useId,
  useRef,
  useState,
  type FormEvent,
  type InputHTMLAttributes,
  type ReactNode,
} from 'react';

export const controlClass =
  'min-h-12 w-full rounded-md border border-muted-foreground/60 bg-background px-3 text-base focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';
export const actionClass =
  'min-h-12 rounded-md bg-primary px-4 py-2 font-medium text-primary-foreground disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

export function Field({
  label,
  hint,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const password = props.type === 'password';
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
        {props.required ? ' *' : ''}
      </label>
      <div className="flex gap-2">
        <input
          {...props}
          id={id}
          type={password && visible ? 'text' : props.type}
          aria-describedby={hint ? id + '-hint' : undefined}
          className={controlClass}
        />
        {password && (
          <button
            type="button"
            aria-pressed={visible}
            onClick={() => setVisible(!visible)}
            className="min-h-12 rounded-md border px-3 text-sm"
          >
            {visible ? 'Hide' : 'Show'} password
          </button>
        )}
      </div>
      {hint && (
        <p id={id + '-hint'} className="text-sm text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}

/** Native constraints run before submission; server/schema errors receive focus. */
export function ActionForm({
  title,
  action,
  submitLabel,
  children,
  onSubmit,
}: {
  title: string;
  action: string;
  submitLabel: string;
  children: ReactNode;
  onSubmit: (data: FormData, form: HTMLFormElement) => Promise<string | void>;
}) {
  const id = useId();
  const errorRef = useRef<HTMLParagraphElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    setPending(true);
    setError('');
    setMessage('');
    try {
      setMessage((await onSubmit(data, form)) ?? 'Changes saved.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The request failed.');
      requestAnimationFrame(() => errorRef.current?.focus());
    } finally {
      setPending(false);
    }
  }
  return (
    <form
      action={action}
      method="post"
      onSubmit={submit}
      aria-labelledby={id}
      className="space-y-4 rounded-lg border bg-card p-5"
    >
      <h2 id={id} className="text-lg font-semibold">
        {title}
      </h2>
      {children}
      {error && (
        <p ref={errorRef} tabIndex={-1} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <p role="status" className="text-sm text-muted-foreground">
        {message}
      </p>
      <button type="submit" disabled={pending} className={actionClass}>
        {pending ? 'Working...' : submitLabel}
      </button>
    </form>
  );
}
