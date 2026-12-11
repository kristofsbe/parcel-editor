import { useEffect, useId, useRef } from 'react';
import { TEXT } from '../text.ts';
import { Button } from './ui.tsx';

/** Modal confirm for leaving the page with unsaved changes. Escape means stay. */
export function LeaveDialog({
  onStay,
  onLeave,
}: {
  readonly onStay: () => void;
  readonly onLeave: () => void;
}) {
  const id = useId();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog !== null && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-body`}
      onCancel={(e) => {
        e.preventDefault();
        onStay();
      }}
      className="m-auto max-w-md rounded border border-slate-400 bg-white p-5 text-slate-900"
    >
      <h2 id={`${id}-title`} className="text-lg font-semibold">
        {TEXT.edit.leaveTitle}
      </h2>
      <p id={`${id}-body`} className="mt-2 mb-4 text-sm">
        {TEXT.edit.leaveBody}
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="primary" onClick={onStay} autoFocus>
          {TEXT.edit.leaveStay}
        </Button>
        <Button onClick={onLeave}>{TEXT.edit.leaveGo}</Button>
      </div>
    </dialog>
  );
}
