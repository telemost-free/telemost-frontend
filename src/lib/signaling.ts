export interface ParticipantInfo {
  participant_id: string;
  display_name: string;
}

export type SignalingServerMessage =
  | {
      type: "joined";
      room_id: string;
      participant_id: string;
      participants: ParticipantInfo[];
    }
  | { type: "participant-joined"; participant: ParticipantInfo }
  | { type: "participant-left"; participant_id: string }
  | { type: "offer"; from: string; sdp: RTCSessionDescriptionInit }
  | { type: "answer"; from: string; sdp: RTCSessionDescriptionInit }
  | { type: "ice-candidate"; from: string; candidate: RTCIceCandidateInit }
  | { type: "error"; code: string; message: string };

export type SignalingClientMessage =
  | { type: "join"; password?: string; display_name?: string }
  | { type: "offer"; to: string; sdp: RTCSessionDescriptionInit }
  | { type: "answer"; to: string; sdp: RTCSessionDescriptionInit }
  | { type: "ice-candidate"; to: string; candidate: RTCIceCandidateInit }
  | { type: "leave" };

export function sendSignal(
  ws: WebSocket,
  message: SignalingClientMessage,
): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(message));
  }
}
