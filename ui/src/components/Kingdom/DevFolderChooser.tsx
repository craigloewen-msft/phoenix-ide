import { useCallback, useState } from 'react';
import { api } from '../../api';
import { DirectoryPicker } from '../DirectoryPicker';

interface DevFolderChooserProps {
  /** Currently designated folder, or null when none has been chosen. */
  current: string | null;
  /** Called after the server has accepted and scanned the new folder. */
  onChosen: () => void;
  onCancel?: () => void;
}

/**
 * Designates the dev folder that roots the kingdom. Every git repository
 * directly inside it becomes a land.
 */
export function DevFolderChooser({ current, onChosen, onCancel }: DevFolderChooserProps) {
  const [path, setPath] = useState(current ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = useCallback(async () => {
    const trimmed = path.trim();
    if (!trimmed) return;
    setSaving(true);
    setError(null);
    try {
      await api.setKingdomRoot(trimmed);
      onChosen();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not use that folder');
    } finally {
      setSaving(false);
    }
  }, [path, onChosen]);

  return (
    <div className="kingdom-chooser">
      <p className="kingdom-chooser__prompt">Where do you keep your projects?</p>
      <p className="kingdom-chooser__hint">
        Every git repository directly inside this folder becomes a land in your kingdom.
      </p>
      <DirectoryPicker
        value={path}
        onChange={setPath}
        placeholder="/home/you/dev"
        className="kingdom-chooser__picker"
      />
      {error && <p className="kingdom-chooser__error">✗ {error}</p>}
      <div className="kingdom-chooser__actions">
        <button
          type="button"
          className="kingdom__btn kingdom__btn--wide"
          onClick={submit}
          disabled={saving || path.trim() === ''}
        >
          {saving ? 'Surveying...' : 'Use this folder'}
        </button>
        {onCancel && (
          <button type="button" className="kingdom__btn" onClick={onCancel} disabled={saving}>
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}
