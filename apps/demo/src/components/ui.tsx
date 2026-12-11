import type { ButtonHTMLAttributes, ReactNode } from 'react';

type Variant = 'primary' | 'secondary' | 'danger';

const VARIANT: Record<Variant, string> = {
  primary: 'bg-blue-800 text-white border-blue-800 hover:bg-blue-900',
  secondary: 'bg-white text-slate-900 border-slate-500 hover:bg-slate-100',
  danger: 'bg-white text-red-800 border-red-800 hover:bg-red-50',
};

export function Button({
  variant = 'secondary',
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { readonly variant?: Variant }) {
  return (
    <button
      type="button"
      className={`inline-flex items-center rounded border px-3 py-1.5 text-sm font-medium cursor-pointer aria-disabled:cursor-not-allowed aria-disabled:opacity-60 ${VARIANT[variant]} ${className}`}
      {...props}
    />
  );
}

/** Polite status line; keep it mounted so changes are announced. */
export function Status({ children }: { readonly children: ReactNode }) {
  return (
    <p role="status" className="min-h-6 text-sm text-slate-700">
      {children}
    </p>
  );
}

/** Error box; keep it mounted (empty) so new text is announced. */
export function Alert({ children }: { readonly children: ReactNode }) {
  const empty =
    children === null || children === undefined || children === '' || children === false;
  return (
    <div
      role="alert"
      className={empty ? '' : 'rounded border border-red-800 bg-red-50 p-3 text-sm text-red-900'}
    >
      {children}
    </div>
  );
}
