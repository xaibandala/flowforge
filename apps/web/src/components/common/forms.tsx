import {
  useId,
  useRef,
  useState,
  type FormEvent,
  type InputHTMLAttributes,
  type ReactNode,
} from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import IconButton from '@mui/material/IconButton';
import InputAdornment from '@mui/material/InputAdornment';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { Eye, EyeOff } from 'lucide-react';

/** @deprecated Tailwind classes from before the MUI migration; removed once no page uses them. */
export const controlClass =
  'h-10 w-full rounded-md border border-muted-foreground/40 bg-background px-3 text-sm';
/** @deprecated See controlClass. */
export const actionClass =
  'inline-flex h-10 items-center justify-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground';

/** Hides content visually but keeps it for screen readers. */
export const visuallyHidden = {
  position: 'absolute',
  width: 1,
  height: 1,
  p: 0,
  m: -1,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
  border: 0,
} as const;

type FieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'size' | 'color'> & {
  label: string;
  hint?: string;
};

/**
 * A labelled text input (MUI TextField). Passwords get a visibility button. Native constraints
 * (required, minLength, maxLength, type) stay on the <input>, so the browser validates on submit.
 */
export function Field({
  label,
  hint,
  name,
  type,
  required,
  defaultValue,
  value,
  onChange,
  placeholder,
  autoComplete,
  autoFocus,
  disabled,
  id,
  ...input
}: FieldProps) {
  const [visible, setVisible] = useState(false);
  const password = type === 'password';
  return (
    <TextField
      id={id}
      label={label}
      name={name}
      type={password && visible ? 'text' : type}
      required={required}
      defaultValue={defaultValue}
      value={value}
      onChange={onChange as never}
      placeholder={placeholder}
      autoComplete={autoComplete}
      autoFocus={autoFocus}
      disabled={disabled}
      helperText={hint}
      slotProps={{
        htmlInput: input,
        inputLabel: type === 'color' ? { shrink: true } : undefined,
        input: password
          ? {
              endAdornment: (
                <InputAdornment position="end">
                  {/* One fixed name with aria-pressed, so screen readers announce the change. */}
                  <IconButton
                    edge="end"
                    size="small"
                    aria-label="Show password"
                    aria-pressed={visible}
                    title={visible ? 'Hide password' : 'Show password'}
                    onClick={() => setVisible(!visible)}
                  >
                    {visible ? <EyeOff size={16} /> : <Eye size={16} />}
                  </IconButton>
                </InputAdornment>
              ),
            }
          : undefined,
      }}
      sx={type === 'color' ? { width: 96 } : undefined}
    />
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
  const errorRef = useRef<HTMLDivElement>(null);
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
        <Alert
          ref={errorRef}
          tabIndex={-1}
          role="alert"
          severity="error"
          variant={inline ? 'standard' : 'outlined'}
          sx={inline ? { flexBasis: '100%' } : undefined}
        >
          {error}
        </Alert>
      )}
      {/* Always rendered so screen readers announce new messages. */}
      <Box role="status" sx={message ? { flexBasis: inline ? '100%' : undefined } : visuallyHidden}>
        {message && (
          <Alert role="none" severity="success" variant={inline ? 'standard' : 'outlined'}>
            {message}
          </Alert>
        )}
      </Box>
    </>
  );
  const button = (
    <Button
      type="submit"
      variant="contained"
      color={danger ? 'error' : 'primary'}
      disabled={pending}
      fullWidth={plain}
      size={plain ? 'large' : 'medium'}
      sx={inline ? { height: 40, flexShrink: 0 } : undefined}
    >
      {pending ? 'Working...' : submitLabel}
    </Button>
  );
  const heading = (
    <Typography id={id} variant="h3" component="h2" sx={card ? undefined : visuallyHidden}>
      {title}
    </Typography>
  );

  if (card)
    return (
      <Card
        component="form"
        action={action}
        method="post"
        onSubmit={submit}
        aria-labelledby={id}
        sx={danger ? { borderColor: 'error.main' } : undefined}
      >
        <Stack spacing={2.5} sx={{ p: 2.5 }}>
          <Box>
            {heading}
            {description && (
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                {description}
              </Typography>
            )}
          </Box>
          {children}
          {feedback}
        </Stack>
        <Box
          sx={{
            display: 'flex',
            justifyContent: 'flex-end',
            px: 2.5,
            py: 1.5,
            borderTop: 1,
            borderColor: danger ? 'error.main' : 'divider',
            bgcolor: 'action.hover',
          }}
        >
          {button}
        </Box>
      </Card>
    );

  return (
    <Box
      component="form"
      action={action}
      method="post"
      onSubmit={submit}
      aria-labelledby={id}
      sx={
        inline
          ? { display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: 1 }
          : { display: 'flex', flexDirection: 'column', gap: 2.5 }
      }
    >
      {heading}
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
    </Box>
  );
}
