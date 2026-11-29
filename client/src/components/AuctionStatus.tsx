import type { AuctionStatus } from "../lib/types";
import { Badge } from "./ui/Badge";

export function AuctionStatusBadge({ status }: { status: AuctionStatus }) {
  const tone =
    status === "LIVE"
      ? "solid"
      : status === "PAUSED"
      ? "warning"
      : status === "CANCELLED"
      ? "error"
      : "default";

  return <Badge tone={tone}>{status}</Badge>;
}
