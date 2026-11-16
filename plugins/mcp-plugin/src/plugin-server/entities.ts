import { Column, Entity, Index, PrimaryColumn } from "typeorm";
import type { McpScope } from "./policy.js";

@Entity()
export class McpConnection {
  @PrimaryColumn({ type: "varchar", length: 36 }) id: string;
  @Column({ type: "varchar", length: 80 }) name: string;
  @Index({ unique: true })
  @Column({ type: "varchar", length: 64 })
  tokenHash: string;
  @Column({ type: "varchar", length: 64 }) ownerUserId: string;
  @Column({ type: "varchar", length: 64, nullable: true }) issuerUserId:
    | string
    | null;
  @Column({ type: "varchar", length: 64 }) channelId: string;
  @Column("simple-json") scopes: McpScope[];
  @Column() createdAt: Date;
  @Column() expiresAt: Date;
  @Column({ type: Date, nullable: true }) revokedAt: Date | null;
}

@Entity()
export class McpOAuthRequest {
  @PrimaryColumn({ type: "varchar", length: 64 }) id: string;
  @Column("simple-json") data: {
    clientId: string;
    redirectUri: string;
    resource: string;
    scopes: McpScope[];
    state?: string;
    challenge: string;
    browserHash: string;
  };
  @Column() expiresAt: Date;
  @Column({ type: "varchar", length: 64, nullable: true }) ownerUserId:
    | string
    | null;
  @Column({ type: "varchar", length: 64, nullable: true }) codeHash:
    | string
    | null;
  @Column({ type: "varchar", length: 36, nullable: true }) connectionId:
    | string
    | null;
  @Column({ type: Date, nullable: true }) consumedAt: Date | null;
}

@Entity()
export class McpOAuthToken {
  @PrimaryColumn({ type: "varchar", length: 64 }) id: string;
  @Column({ type: "varchar", length: 36 }) connectionId: string;
  @Column({ type: "varchar", length: 200 }) clientId: string;
  @Column({ type: "varchar", length: 2048 }) resource: string;
  @Column("simple-json") scopes: McpScope[];
  @Column({ type: "varchar", length: 8 }) kind: "access" | "refresh";
  @Column() expiresAt: Date;
  @Column({ type: Date, nullable: true }) consumedAt: Date | null;
}

@Entity()
@Index(["connectionId", "createdAt"])
export class McpActivity {
  @PrimaryColumn({ type: "varchar", length: 36 }) id: string;
  @Column({ type: "varchar", length: 36 }) connectionId: string;
  @Column() createdAt: Date;
  @Column({ type: "varchar", length: 64 }) action: string;
  @Column({ type: "varchar", length: 16 }) outcome: string;
}
