import { useInstall } from '../pwa';

/** Settings → Install: how to put the app on the home screen (spec 1). */
export default function InstallSection() {
  const { kind, install } = useInstall();
  return (
    <section className="backup">
      <h3 className="section-title">Install on your phone</h3>
      {kind === 'installed' && <p className="muted small">Installed. It opens from your home screen and works without internet.</p>}
      {kind === 'prompt' && (
        <>
          <p className="muted small">Add it to your home screen so it opens like an app and works without internet.</p>
          <button className="btn btn-primary btn-block" onClick={() => void install()}>
            Install app
          </button>
        </>
      )}
      {kind === 'ios' && (
        <p className="muted small">
          In Safari, tap the Share button (the square with an arrow), then <strong>Add to Home Screen</strong>. It then opens like an app and works
          without internet.
        </p>
      )}
      {kind === 'manual' && (
        <p className="muted small">
          Open your browser's menu and choose <strong>Install app</strong> or <strong>Add to Home Screen</strong>. It then opens like an app and works
          without internet.
        </p>
      )}
      {kind === 'embedded' && (
        <p className="muted small">
          You're viewing the app inside another page, which can't install it or keep it offline. Open it from its own web address to install it.
        </p>
      )}
    </section>
  );
}
