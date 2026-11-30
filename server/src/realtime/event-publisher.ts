import { emitAuctionEvent, emitToAuctionRoom } from "../realtime/socket.js";

export type CountdownTickCode =
  | "COUNTDOWN_3"
  | "COUNTDOWN_2"
  | "COUNTDOWN_1"
  | "COUNTDOWN_EXPIRED";

export interface AuctionEventPublisher {
  publish(event: string, payload: Record<string, unknown>): void;
  publishToAuction?(auctionId: string, event: string, payload: Record<string, unknown>): void;
}

export class InProcessAuctionEventPublisher implements AuctionEventPublisher {
  publish(event: string, payload: Record<string, unknown>): void {
    emitAuctionEvent(event, payload);
  }

  publishToAuction(auctionId: string, event: string, payload: Record<string, unknown>): void {
    emitToAuctionRoom(auctionId, event, payload);
  }
}

let activePublisher: AuctionEventPublisher = new InProcessAuctionEventPublisher();

export function setAuctionEventPublisher(publisher: AuctionEventPublisher): void {
  activePublisher = publisher;
}

export function getAuctionEventPublisher(): AuctionEventPublisher {
  return activePublisher;
}
