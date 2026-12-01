import React from "react";
import { Filter, Truck } from "lucide-react";
import PageHeader from "@/components/shared/PageHeader";

export default function AdminJobSettings() {
  return (
    <div className="mx-auto max-w-3xl space-y-6 p-4 sm:p-6">
      <PageHeader title="Job visibility" subtitle="MoveZW marketplace-wide driver access." icon={Filter} />
      <section className="rounded-2xl border border-border bg-card p-5 shadow-sm">
        <div className="flex items-start gap-4">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Truck className="h-5 w-5" />
          </div>
          <div>
            <h2 className="font-semibold">All jobs visible to all approved drivers</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Vehicle-size filtering is disabled. Every approved driver can see every open job and submit a bid, regardless of the truck or vehicle category on their profile.
            </p>
            <p className="mt-3 text-xs text-muted-foreground">
              Driver approval, account suspension, job expiry, wallet rules and the rule that only one driver can be assigned to a job remain in effect.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
