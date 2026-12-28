import React, { useState } from "react";
import { Bell, Volume2, VolumeX } from "lucide-react";
import NotificationSettings from "@/components/NotificationSettings";
import { isNotificationSoundEnabled, setNotificationSoundEnabled } from "@/lib/devicePreferences";
import { playNotificationChime } from "@/lib/sound";
import PageHeader from "@/components/shared/PageHeader";

export default function BusinessSettings() {
  const [soundEnabled, setSoundEnabled] = useState(isNotificationSoundEnabled);
  const toggleSound = () => {
    const enabled = !soundEnabled;
    setNotificationSoundEnabled(enabled);
    setSoundEnabled(enabled);
  };

  return <div className="mx-auto max-w-4xl space-y-6 p-4 sm:p-6">
    <PageHeader title="Fleet Settings" subtitle="Configure how MoveZW alerts you about fleet jobs and activity." />
    <NotificationSettings description="Enable device notifications for customer jobs and choose the alert vibration." showVibrationWhenPushOff />
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          {soundEnabled ? <Volume2 className="mt-0.5 h-5 w-5 text-[#2363d8]" /> : <VolumeX className="mt-0.5 h-5 w-5 text-slate-400" />}
          <div><h2 className="text-sm font-semibold text-[#1e2f5e]">In-app alert tone</h2><p className="mt-1 max-w-xl text-xs text-slate-500">Play a tone when a new job arrives while MoveZW is open. Background notification sounds follow browser or phone settings.</p></div>
        </div>
        <button type="button" className="inline-flex h-9 items-center justify-center rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-[#1e2f5e] hover:bg-blue-50" onClick={toggleSound}>{soundEnabled ? "Turn tone off" : "Turn tone on"}</button>
      </div>
      {soundEnabled && <button type="button" className="mt-3 inline-flex h-8 items-center gap-2 rounded-lg px-3 text-sm font-medium text-slate-600 hover:bg-slate-100" onClick={() => { void playNotificationChime(); }}><Bell className="h-4 w-4 text-[#ff922b]" />Preview tone</button>}
    </section>
  </div>;
}
