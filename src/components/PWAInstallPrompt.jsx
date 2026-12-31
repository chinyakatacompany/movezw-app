import { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Download, Share, X } from 'lucide-react';

const DISMISSED_KEY = 'movezw-pwa-install-dismissed-until';
const DISMISS_FOR_MS = 7 * 24 * 60 * 60 * 1000;

function isIOSDevice() {
  const ua = window.navigator.userAgent || '';
  return /iPhone|iPad|iPod/i.test(ua) ||
    (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1);
}

function isRunningInstalled() {
  return window.matchMedia?.('(display-mode: standalone)').matches ||
    window.navigator.standalone === true;
}

export default function PWAInstallPrompt() {
  const [installPrompt, setInstallPrompt] = useState(null);
  const [visible, setVisible] = useState(false);
  const [showInstructions, setShowInstructions] = useState(false);
  const [ios, setIos] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (Capacitor.isNativePlatform() || isRunningInstalled()) return undefined;

    const onBeforeInstall = (event) => {
      event.preventDefault();
      setInstallPrompt(event);
    };
    const onInstalled = () => {
      setVisible(false);
      setInstallPrompt(null);
      try { window.localStorage.setItem('movezw-pwa-installed', '1'); } catch {}
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);

    let showTimer;
    try {
      const dismissedUntil = Number(window.localStorage.getItem(DISMISSED_KEY) || 0);
      const alreadyInstalled = window.localStorage.getItem('movezw-pwa-installed') === '1';
      if (!alreadyInstalled && Date.now() >= dismissedUntil) {
        showTimer = window.setTimeout(() => {
          setIos(isIOSDevice());
          setVisible(true);
        }, 700);
      }
    } catch {
      showTimer = window.setTimeout(() => {
        setIos(isIOSDevice());
        setVisible(true);
      }, 700);
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
      if (showTimer) window.clearTimeout(showTimer);
    };
  }, []);

  const dismiss = () => {
    try { window.localStorage.setItem(DISMISSED_KEY, String(Date.now() + DISMISS_FOR_MS)); } catch {}
    setVisible(false);
  };

  const install = async () => {
    if (!installPrompt) {
      setShowInstructions(true);
      return;
    }
    setBusy(true);
    try {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice?.outcome === 'accepted') setVisible(false);
      setInstallPrompt(null);
    } catch (error) {
      console.error('MoveZW install prompt failed:', error);
      setShowInstructions(true);
    } finally {
      setBusy(false);
    }
  };

  if (!visible) return null;

  return (
    <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-slate-950/55 p-4" role="presentation">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="movezw-install-title"
        className="relative w-full max-w-sm overflow-hidden rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-2xl"
      >
        <button
          type="button"
          onClick={dismiss}
          aria-label="Close install prompt"
          className="absolute right-3 top-3 rounded-full p-2 text-slate-500 hover:bg-slate-100"
        >
          <X size={19} />
        </button>
        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-orange-50 text-orange-600">
          <Download size={30} strokeWidth={2.2} />
        </div>
        <p className="mb-1 text-xs font-bold uppercase tracking-[0.18em] text-orange-600">MoveZW app</p>
        <h2 id="movezw-install-title" className="text-xl font-extrabold text-slate-900">Install MoveZW</h2>
        <p className="mt-2 text-sm leading-6 text-slate-600">
          Add MoveZW to your home screen for quicker access to transport bookings, deliveries and fleet management.
        </p>

        {showInstructions && ios ? (
          <div className="mt-5 rounded-xl bg-slate-50 p-4 text-left text-sm text-slate-700">
            <p className="mb-3 flex items-center gap-2 font-bold text-slate-900"><Share size={17} /> Add MoveZW on iPhone or iPad</p>
            <ol className="list-decimal space-y-2 pl-5">
              <li>Tap the <strong>Share</strong> button in your browser.</li>
              <li>Scroll down and choose <strong>Add to Home Screen</strong>.</li>
              <li>Tap <strong>Add</strong> to finish.</li>
            </ol>
          </div>
        ) : showInstructions ? (
          <div className="mt-5 rounded-xl bg-slate-50 p-4 text-left text-sm text-slate-700">
            Open your browser menu and choose <strong>Install app</strong> or <strong>Add to Home Screen</strong>, then follow the confirmation steps.
          </div>
        ) : null}

        <button
          type="button"
          onClick={install}
          disabled={busy}
          className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-orange-600 px-5 py-3.5 text-sm font-bold text-white shadow-lg shadow-orange-600/20 transition hover:bg-orange-700 disabled:opacity-60"
        >
          <Download size={18} />
          {busy ? 'Opening install options…' : (ios ? 'How to install' : 'Install MoveZW')}
        </button>
        <button type="button" onClick={dismiss} className="mt-3 w-full rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-500 hover:bg-slate-50">
          Maybe later
        </button>
        <p className="mt-3 text-[11px] leading-4 text-slate-400">Installation is free. You can keep using MoveZW in your browser too.</p>
      </section>
    </div>
  );
}
