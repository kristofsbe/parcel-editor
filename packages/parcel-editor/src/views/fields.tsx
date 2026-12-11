import { useState, type ReactNode } from 'react';

// Tailwind classes (prefix `pe`, no preflight). Focus rings are always visible
// on keyboard focus; text colours have at least 4.5:1 contrast on white.
const focus =
  'pe:focus-visible:outline-3 pe:focus-visible:outline-offset-2 pe:focus-visible:outline-blue-700';
const fieldsetBox = 'pe:m-0 pe:flex pe:rounded pe:border pe:border-solid pe:border-gray-300 pe:p-2';
export const css = {
  button: `pe:inline-flex pe:items-center pe:gap-1 pe:rounded pe:border pe:border-solid pe:border-gray-500 pe:bg-white pe:px-3 pe:py-1.5 pe:text-sm pe:font-medium pe:text-gray-900 pe:cursor-pointer pe:hover:bg-gray-100 pe:aria-disabled:cursor-not-allowed pe:aria-disabled:text-gray-500 pe:aria-disabled:bg-gray-50 pe:aria-pressed:bg-blue-50 pe:aria-pressed:border-blue-700 ${focus}`,
  primary: `pe:inline-flex pe:items-center pe:gap-1 pe:rounded pe:border pe:border-solid pe:border-blue-800 pe:bg-blue-700 pe:px-3 pe:py-1.5 pe:text-sm pe:font-semibold pe:text-white pe:cursor-pointer pe:hover:bg-blue-800 pe:aria-disabled:cursor-not-allowed pe:aria-disabled:bg-gray-500 pe:aria-disabled:border-gray-600 ${focus}`,
  danger: `pe:inline-flex pe:items-center pe:gap-1 pe:rounded pe:border pe:border-solid pe:border-red-700 pe:bg-white pe:px-3 pe:py-1.5 pe:text-sm pe:font-medium pe:text-red-800 pe:cursor-pointer pe:hover:bg-red-50 ${focus}`,
  input: `pe:box-border pe:w-full pe:min-w-0 pe:rounded pe:border pe:border-solid pe:border-gray-500 pe:bg-white pe:px-2 pe:py-1 pe:text-sm pe:text-gray-900 pe:aria-invalid:border-red-700 pe:aria-invalid:border-2 ${focus}`,
  number: 'pe:font-mono pe:tabular-nums',
  label: 'pe:block pe:text-sm pe:font-medium pe:text-gray-900',
  hint: 'pe:text-sm pe:text-gray-700',
  error: 'pe:text-sm pe:text-red-700',
  warning: 'pe:text-sm pe:text-amber-800',
  heading: `pe:m-0 pe:text-base pe:font-semibold pe:text-gray-900 ${focus}`,
  section:
    'pe:flex pe:flex-col pe:gap-3 pe:rounded pe:border pe:border-solid pe:border-gray-300 pe:bg-white pe:p-3',
  table: 'pe:w-full pe:border-collapse pe:text-sm pe:text-gray-900',
  th: 'pe:border-0 pe:border-b pe:border-solid pe:border-gray-300 pe:px-2 pe:py-1 pe:text-left pe:font-semibold',
  td: 'pe:border-0 pe:border-b pe:border-solid pe:border-gray-200 pe:px-2 pe:py-1 pe:align-middle',
  caption: 'pe:text-left pe:text-sm pe:font-semibold pe:pb-1',
  row: 'pe:flex pe:flex-wrap pe:items-end pe:gap-2',
  fieldset: `${fieldsetBox} pe:flex-col pe:gap-2`,
  fieldsetRow: `${fieldsetBox} pe:flex-row pe:flex-wrap pe:gap-3`,
  legend: 'pe:px-1 pe:text-sm pe:font-semibold pe:text-gray-900',
  srOnly: 'pe:sr-only',
};

export function Sr({ children }: { children: ReactNode }) {
  return <span className={css.srOnly}>{children}</span>;
}

/**
 * A button that stays focusable when it cannot be used (aria-disabled), so
 * focus is not lost when, for example, Undo runs out of steps.
 */
export function Button({
  variant = 'button',
  disabled = false,
  onClick,
  children,
  ...rest
}: {
  variant?: 'button' | 'primary' | 'danger';
  disabled?: boolean;
  onClick?: () => void;
  children: ReactNode;
  id?: string;
  type?: 'button' | 'submit';
  'aria-pressed'?: boolean;
  'aria-keyshortcuts'?: string;
  'aria-describedby'?: string;
}) {
  return (
    <button
      type="button"
      className={css[variant]}
      aria-disabled={disabled ? true : undefined}
      onClick={(event) => {
        if (disabled) {
          event.preventDefault();
          return;
        }
        onClick?.();
      }}
      {...rest}
    >
      {children}
    </button>
  );
}

export interface CommitInputProps {
  readonly id: string;
  readonly label: ReactNode;
  readonly labelHidden?: boolean;
  /** The value as stored; the field shows it unless the user is typing. */
  readonly value: string;
  /**
   * Called on Enter, or when the field loses focus with changed text.
   * Returns an error to show when the text is not valid, else null.
   */
  readonly onCommit: (text: string, how: 'enter' | 'blur') => string | null;
  /** Refusal of the last command from this field. */
  readonly error?: string | null;
  readonly hint?: string;
  /** Id of another element that describes the field (for example a warning). */
  readonly describedBy?: string;
  readonly inputMode?: 'decimal' | 'numeric' | 'text';
  readonly className?: string;
}

/**
 * Text field that applies its value on Enter or blur and restores it on
 * Escape. While it holds unapplied text it is marked `data-pe-dirty`, so the
 * editor's Ctrl+Z and Escape shortcuts leave the browser's text editing alone.
 */
export function CommitInput({
  id,
  label,
  labelHidden = false,
  value,
  onCommit,
  error = null,
  hint,
  describedBy: extra,
  inputMode = 'text',
  className,
}: CommitInputProps) {
  const [text, setText] = useState(value);
  const [seen, setSeen] = useState(value);
  const [tried, setTried] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  if (value !== seen) {
    setSeen(value);
    setText(value);
    setTried(null);
    setLocalError(null);
  }
  const dirty = text !== value;
  const shown = localError ?? (tried === text ? error : null);
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;
  const describedBy = [
    hint === undefined ? null : hintId,
    extra ?? null,
    shown === null ? null : errorId,
  ]
    .filter((x) => x !== null)
    .join(' ');

  const commit = (how: 'enter' | 'blur'): void => {
    if (!dirty || (how === 'blur' && tried === text)) return;
    setTried(text);
    setLocalError(onCommit(text, how));
  };

  return (
    <div className={className}>
      <label htmlFor={id} className={labelHidden ? css.srOnly : css.label}>
        {label}
      </label>
      <input
        id={id}
        type="text"
        inputMode={inputMode}
        autoComplete="off"
        spellCheck={false}
        className={`${css.input} ${inputMode === 'text' ? '' : css.number}`}
        value={text}
        data-pe-dirty={dirty ? 'true' : undefined}
        aria-invalid={shown === null ? undefined : true}
        aria-describedby={describedBy === '' ? undefined : describedBy}
        onChange={(event) => {
          setText(event.target.value);
          setLocalError(null);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commit('enter');
          } else if (event.key === 'Escape' && dirty) {
            event.preventDefault();
            event.stopPropagation();
            setText(value);
            setTried(null);
            setLocalError(null);
          }
        }}
        onBlur={() => commit('blur')}
      />
      {hint === undefined ? null : (
        <p id={hintId} className={`pe:m-0 ${css.hint}`}>
          {hint}
        </p>
      )}
      {shown === null ? null : (
        <p id={errorId} className={`pe:m-0 ${css.error}`}>
          {shown}
        </p>
      )}
    </div>
  );
}

/**
 * A plain labelled text field for forms that submit several values at once.
 * While it holds text it is marked `data-pe-dirty`, so the editor's Ctrl+Z
 * and Escape shortcuts leave it alone.
 */
export function Field({
  id,
  label,
  value,
  onChange,
  error,
  hint,
  inputMode = 'decimal',
}: {
  id: string;
  label: string;
  value: string;
  onChange: (text: string) => void;
  error?: string | null;
  hint?: string;
  inputMode?: 'decimal' | 'numeric' | 'text';
}) {
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;
  const describedBy = [hint === undefined ? null : hintId, error ? errorId : null]
    .filter((x) => x !== null)
    .join(' ');
  return (
    <div className="pe:flex pe:min-w-32 pe:flex-1 pe:flex-col pe:gap-1">
      <label htmlFor={id} className={css.label}>
        {label}
      </label>
      <input
        id={id}
        type="text"
        inputMode={inputMode}
        autoComplete="off"
        spellCheck={false}
        className={`${css.input} ${css.number}`}
        value={value}
        data-pe-dirty={value === '' ? undefined : 'true'}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy === '' ? undefined : describedBy}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          // Escape clears typed text first; the editor's Escape (cancel the
          // drawing or plan) only runs from an empty field.
          if (event.key === 'Escape' && value !== '') {
            event.preventDefault();
            event.stopPropagation();
            onChange('');
          }
        }}
      />
      {hint === undefined ? null : (
        <p id={hintId} className={`pe:m-0 ${css.hint}`}>
          {hint}
        </p>
      )}
      {error ? (
        <p id={errorId} className={`pe:m-0 ${css.error}`}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Inline refusal for a panel; the live region announces the same text. */
export function InlineRefusal({ text }: { text: string | null }) {
  return text === null ? null : <p className={`pe:m-0 ${css.error}`}>{text}</p>;
}
