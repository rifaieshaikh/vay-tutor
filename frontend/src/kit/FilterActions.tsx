export function FilterActions({ onReset, onClose }: { onReset: () => void; onClose: () => void }) {
  return (
    <div className="dialog-actions span-2">
      <button type="button" className="quiet" onClick={onReset}>Reset</button>
      <button type="button" className="secondary" onClick={onClose}>Cancel</button>
      <button type="submit">Apply</button>
    </div>
  );
}
