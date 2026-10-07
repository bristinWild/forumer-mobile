import type { Role, StepId } from "@/lib/activation";

export type Participant = {
  id: string;
  token: string;
  name: string;
  role: Role;
  steps: StepId[];
  atLaptop: boolean;
  laptopAt: number | null;
  joinedAt: number;
  updatedAt: number;
};

export type Post = {
  id: string;
  participantId: string;
  name: string;
  role: Role;
  body: string;
  createdAt: number;
};

export type Session = {
  code: string;
  circleName: string;
  roomTarget: number;
  publisherTarget: number;
  createdAt: number;
  participants: Participant[];
  posts: Post[];
};

export type PublicParticipant = Omit<Participant, "token">;

export type PublicSession = Omit<Session, "participants"> & {
  participants: PublicParticipant[];
};

export function toPublic(session: Session): PublicSession {
  return {
    code: session.code,
    circleName: session.circleName,
    roomTarget: session.roomTarget,
    publisherTarget: session.publisherTarget,
    createdAt: session.createdAt,
    posts: session.posts,
    participants: session.participants.map((person) => ({
      id: person.id,
      name: person.name,
      role: person.role,
      steps: person.steps,
      atLaptop: person.atLaptop,
      laptopAt: person.laptopAt,
      joinedAt: person.joinedAt,
      updatedAt: person.updatedAt,
    })),
  };
}
