import { useCallback, useEffect, useRef, useState } from "react";
import { geolocationUnavailableReason, locationErrorMessage } from "@/lib/geo";

// Keep a live GPS watch for every signed-in or public MoveZW screen while the
// app is visible. Coordinates are deliberately not uploaded or stored here;
// driver trip/profile sharing remains controlled by DriverLocationPing.
export default function LocationOnOpen() {
  const [problem, setProblem] = useState("");
  const [checking, setChecking] = useState(false);
  const watchId = useRef(null);

  const stopWatching = useCallback(() => {
    if (watchId.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchId.current);
    }
    watchId.current = null;
  }, []);

  const startWatching = useCallback(() => {
    if (document.visibilityState !== "visible") {
      stopWatching();
      return;
    }
    if (watchId.current !== null) return;

    const unavailable = geolocationUnavailableReason();
    if (unavailable) {
      setProblem(unavailable);
      return;
    }

    setChecking(true);
    watchId.current = navigator.geolocation.watchPosition(
      () => {
        setProblem("");
        setChecking(false);
      },
      (error) => {
        watchId.current = null;
        setProblem(locationErrorMessage(error));
        setChecking(false);
      },
      {
        enableHighAccuracy: true,
        timeout: 20000,
        maximumAge: 0,
      },
    );
  }, [stopWatching]);

  useEffect(() => {
    startWatching();
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") startWatching();
      else stopWatching();
    };
    const onPageShow = () => startWatching();

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pageshow", onPageShow);
      stopWatching();
    };
  }, [startWatching, stopWatching]);

  return problem ? (
    <aside role="status" className="fixed inset-x-2 top-2 z-50 mx-auto max-w-md rounded-xl border bg-background p-3 text-sm shadow-lg">
      <p>{problem}</p>
      <p className="mt-1 text-muted-foreground">MoveZW needs location access while the app is open. Turn on your phone's location service and allow location permission for MoveZW.</p>
      <button type="button" disabled={checking} onClick={() => { stopWatching(); startWatching(); }} className="mt-2 font-semibold text-primary">
        {checking ? "Checking location…" : "Enable location"}
      </button>
    </aside>
  ) : null;
}
