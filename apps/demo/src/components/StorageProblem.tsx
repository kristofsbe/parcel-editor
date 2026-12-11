import { useState } from 'react';
import { TEXT } from '../text.ts';
import { Button } from './ui.tsx';

/** Unreadable saved data: say so, and offer to delete it (with a confirm step). */
export function StorageProblem({
  message,
  onReset,
}: {
  readonly message: string;
  readonly onReset: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  return (
    <div
      role="alert"
      className="flex flex-col gap-2 rounded border border-red-800 bg-red-50 p-3 text-sm text-red-900"
    >
      <p className="m-0 font-medium">{message}</p>
      <p className="m-0">{TEXT.storage.resetHint}</p>
      {confirming ? (
        <div
          role="group"
          aria-label={TEXT.storage.resetConfirm}
          className="flex flex-wrap items-center gap-2"
        >
          <span>{TEXT.storage.resetConfirm}</span>
          <Button variant="danger" onClick={onReset}>
            {TEXT.storage.resetYes}
          </Button>
          <Button onClick={() => setConfirming(false)}>{TEXT.storage.resetNo}</Button>
        </div>
      ) : (
        <div>
          <Button variant="danger" onClick={() => setConfirming(true)}>
            {TEXT.storage.resetButton}
          </Button>
        </div>
      )}
    </div>
  );
}
