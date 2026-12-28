import MapProviderSwitch from "@/components/MapProviderSwitch";
import ShipmentMapOpen from "@/components/ShipmentMapOpen";
import { GoogleShipmentMap } from "@/components/GoogleMapsViews";

export default function FleetTrackingMap({ markers = [], height = 440 }) {
  const shipments = markers.map((item) => ({
    id: item.id,
    label: item.label,
    color: item.color || "#1e2f5e",
    position: [Number(item.lat), Number(item.lng)],
  })).filter((item) => item.position.every(Number.isFinite));
  return <MapProviderSwitch google={GoogleShipmentMap} fallback={ShipmentMapOpen} mapProps={{ shipments, height }} />;
}
