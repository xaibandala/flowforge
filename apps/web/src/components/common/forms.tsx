import {
  useId,
  useRef,
  useState,
  type FormEvent,
  type InputHTMLAttributes,
  type ReactNode,
} from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { cn } from '@/lib/utils';

export const controlClass =
  'h-10 w-full rounded-md border border-muted-foreground/40 bg-background px-3 text-sm shadow-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';
export const actionClass =
  'inline-flex h-10 items-center justify-center gap-2 rounded-md bg-primary px-4 text-sm font-medium whitespace-nowrap text-primary-foreground shadow-xs hover:bg-primary/90 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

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
      <div className="relative">
        <input
          {...props}
          id={id}
          type={password && visible ? 'text' : props.type}
          aria-describedby={hint ? id + '-hint' : undefined}
          className={cn(
            controlClass,
            props.type === 'color' && 'w-20 cursor-pointer p-1',
            password && 'pr-10',
          )}
        />
        {password && (
          // One fixed name with aria-pressed, so screen readers announce the state change.
          <button
            type="button"
            aria-label="Show password"
            aria-pressed={visible}
            title={visible ? 'Hide password' : 'Show password'}
            onClick={() => setVisible(!visible)}
            className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r-md text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            {visible ? (
              <EyeOff className="size-4" aria-hidden />
            ) : (
              <Eye className="size-4" aria-hidden />
            )}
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

/**
 * Native constraints run before submission; server/schema errors receive focus.
 * Layouts: a card with a footer (default), `plain` for auth pages (no card, full-width button),
 * or `inline` for one-row forms (fields and button side by side, title for screen readers).
 */
export function ActionForm({
  title,
  description,
  action,
  submitLabel,
  children,
  onSubmit,
  plain = false,
  inline = false,
  danger = false,
}: {
  title: string;
  description?: ReactNode;
  action: string;
  submitLabel: string;
  children?: ReactNode;
  plain?: boolean;
  inline?: boolean;
  /** Destructive action: red border and button. */
  danger?: boolean;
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
  const card = !plain && !inline;
  const feedback = (
    <>
      {error && (
        <p
          ref={errorRef}
          tabIndex={-1}
          role="alert"
          className={cn(
            'text-sm text-destructive',
            inline && 'basis-full',
            plain && 'rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2',
          )}
        >
          {error}
        </p>
      )}
      <p
        role="status"
        className={cn(
          'text-sm text-muted-foreground',
          inline && 'basis-full',
          plain && message && 'rounded-md border bg-muted px-3 py-2 text-foreground',
          !message && 'sr-only',
        )}
      >
        {message}
      </p>
    </>
  );
  const button = (
    <button
      type="submit"
      disabled={pending}
      className={cn(
        actionClass,
        plain && 'w-full',
        danger && 'bg-destructive text-white hover:bg-destructive/90',
      )}
    >
      {pending ? 'Working...' : submitLabel}
    </button>
  );
  return (
    <form
      action={action}
      method="post"
      onSubmit={submit}
      aria-labelledby={id}
      className={cn(
        plain && 'space-y-4',
        inline && 'flex flex-wrap items-end gap-2',
        card && 'overflow-hidden rounded-xl border bg-card',
        card && danger && 'border-destructive/40',
      )}
    >
      {card ? (
        <>
          <div className="space-y-4 p-5">
            <div className="space-y-1">
              <h2 id={id} className="font-semibold">
                {title}
              </h2>
              {description && <p className="text-sm text-muted-foreground">{description}</p>}
            </div>
            {children}
            {feedback}
          </div>
          <div
            className={cn(
              'flex justify-end border-t px-5 py-3',
              danger ? 'border-destructive/30 bg-destructive/5' : 'bg-muted/40',
            )}
          >
            {button}
          </div>
        </>
      ) : (
        <>
          <h2 id={id} className="sr-only">
            {title}
          </h2>
          {children}
          {inline ? (
            <>
              {button}
              {feedback}
            </>
          ) : (
            <>
              {feedback}
              {button}
            </>
          )}
        </>
      )}
    </form>
  );
}
