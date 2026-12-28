import React from "react";
import NotificationSettings from "@/components/NotificationSettings";
import PageHeader from "@/components/shared/PageHeader";

export default function BusinessSettings() {
  return <div className="mx-auto max-w-4xl space-y-6 p-4 sm:p-6">
    <PageHeader title="Fleet Settings" subtitle="Manage the notifications MoveZW sends to this device about fleet jobs and activity." />
    <NotificationSettings
      description="Enable device notifications for customer jobs and choose your preferred vibration alert."
      showVibrationWhenPushOff
    />
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="text-sm font-semibold text-[#1e2f5e]">Device alert permissions</h2>
      <p className="mt-1 text-xs leading-relaxed text-slate-600">For background alerts, allow MoveZW notifications in your browser or phone settings. Sound and vibration may also be controlled by your device’s notification settings.</p>
    </section>
  </div>;
}
