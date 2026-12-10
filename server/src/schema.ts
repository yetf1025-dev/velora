/**
 * Drizzle schema —— Velora 云端协同五张核心表。
 *
 * 约定:
 * - md 正文存 documents.contentMd(MEDIUMTEXT,上限 16MB)
 * - 软删除:documents.status = 'deleted'(查询一律过滤)
 * - 协作权限四级:owner > manager > editor > reader(owner 同时在 collaborators 表)
 * - 资产:磁盘存 server/data/assets/{assetId}/{filename},表存元数据与原路径映射
 * - 评论为云端元数据(锚定 JSON),绝不写入 md 本体
 */
import { relations } from "drizzle-orm";
import {
  boolean,
  index,
  int,
  json,
  mediumtext,
  mysqlEnum,
  mysqlTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";

export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  username: varchar("username", { length: 191 }).notNull(),
  email: varchar("email", { length: 191 }).notNull(),
  displayName: varchar("display_name", { length: 191 }).notNull(),
  feishuOpenId: varchar("feishu_open_id", { length: 64 }),
  feishuUserId: varchar("feishu_user_id", { length: 64 }),
  avatarUrl: varchar("avatar_url", { length: 512 }),
  ldapDn: varchar("ldap_dn", { length: 512 }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => ({
  usersUsernameUq: uniqueIndex("users_username_uq").on(t.username),
  usersEmailUq: uniqueIndex("users_email_uq").on(t.email),
  usersFeishuOpenIdUq: uniqueIndex("users_feishu_open_id_uq").on(t.feishuOpenId),
}));

/** 知识库:团队级文档空间。visibility=discoverable 时非成员可在列表看到简介并申请。 */
export const knowledgeBases = mysqlTable("knowledge_bases", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 191 }).notNull(),
  description: varchar("description", { length: 512 }).notNull().default(""),
  /** 预设 emoji(前端只允许预设,服务端仅存短字符串) */
  icon: varchar("icon", { length: 16 }).notNull().default("📚"),
  ownerId: int("owner_id")
    .notNull()
    .references(() => users.id),
  visibility: mysqlEnum("visibility", ["private", "discoverable"]).notNull().default("private"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/** 知识库成员与角色(四级,与文档角色同构;owner 同时在成员表) */
export const kbMembers = mysqlTable("kb_members", {
  id: int("id").autoincrement().primaryKey(),
  kbId: int("kb_id")
    .notNull()
    .references(() => knowledgeBases.id, { onDelete: "cascade" }),
  userId: int("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  role: mysqlEnum("role", ["owner", "manager", "editor", "reader"]).notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({
  kbUserUq: uniqueIndex("kb_members_kb_user_uq").on(t.kbId, t.userId),
}));

/** 知识库目录(树形,库内共享;权限只由知识库成员决定) */
export const kbFolders = mysqlTable("kb_folders", {
  id: int("id").autoincrement().primaryKey(),
  kbId: int("kb_id")
    .notNull()
    .references(() => knowledgeBases.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 191 }).notNull(),
  parentId: int("parent_id"),
  createdBy: int("created_by")
    .notNull()
    .references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({
  kbParentIdx: index("kb_folders_kb_parent_idx").on(t.kbId, t.parentId),
}));

/** 知识库申请访问:可发现库的非成员申请加入,owner/manager 在站内处理(飞书通知只是附加渠道)。
 *  同一 (库, 人) 只保留一行:pending → approved(已成为成员)/ rejected;被拒后可重新申请(回到 pending)。 */
export const kbAccessRequests = mysqlTable("kb_access_requests", {
  id: int("id").autoincrement().primaryKey(),
  kbId: int("kb_id")
    .notNull()
    .references(() => knowledgeBases.id, { onDelete: "cascade" }),
  userId: int("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  status: mysqlEnum("status", ["pending", "approved", "rejected"]).notNull().default("pending"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  /** 处理人与处理时间(未处理为 null;处理人账号被删则置空) */
  handledBy: int("handled_by").references(() => users.id, { onDelete: "set null" }),
  handledAt: timestamp("handled_at"),
}, (t) => ({
  kbUserUq: uniqueIndex("kb_access_requests_kb_user_uq").on(t.kbId, t.userId),
  kbStatusIdx: index("kb_access_requests_kb_status_idx").on(t.kbId, t.status),
}));

export const documents = mysqlTable("documents", {
  id: int("id").autoincrement().primaryKey(),
  title: varchar("title", { length: 512 }).notNull(),
  ownerId: int("owner_id")
    .notNull()
    .references(() => users.id),
  contentMd: mediumtext("content_md").notNull(),
  version: int("version").notNull().default(1),
  status: mysqlEnum("status", ["active", "archived", "deleted"]).notNull().default("active"),
  linkShare: mysqlEnum("link_share", ["none", "read"]).notNull().default("none"),
  /** 云端个人目录(null = 根);仅组织用,不参与权限 */
  folderId: int("folder_id"),
  /** 归属知识库(null = 个人文档);非空时权限由知识库成员决定,doc_collaborators 不生效 */
  kbId: int("kb_id").references(() => knowledgeBases.id),
  /** 知识库内目录(null = 库根) */
  kbFolderId: int("kb_folder_id").references(() => kbFolders.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => ({
  documentsKbIdx: index("documents_kb_idx").on(t.kbId),
}));

/** 云端目录(树形,属于创建者;仅文档组织,不影响权限/同步) */
export const folders = mysqlTable("folders", {
  id: int("id").autoincrement().primaryKey(),
  ownerId: int("owner_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 191 }).notNull(),
  parentId: int("parent_id"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

/** API Token:AI 工具/脚本以用户身份调用 OpenAPI。
 *  明文 vlt_<32hex> 仅创建时返回;库存 sha256。 */
export const apiTokens = mysqlTable("api_tokens", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 191 }).notNull(),
  tokenHash: varchar("token_hash", { length: 64 }).notNull(),
  /** 明文前 12 位,列表展示识别用 */
  prefix: varchar("prefix", { length: 16 }).notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  lastUsedAt: timestamp("last_used_at"),
}, (t) => ({
  tokenHashUq: uniqueIndex("api_tokens_token_hash_uq").on(t.tokenHash),
}));

/** 版本快照:每次 PUT 成功存一版;冲突合并的 base、误覆盖找回都靠它。
 *  每篇保留最近 REVISION_KEEP(默认 100)版,由路由层负责清理。 */
export const docRevisions = mysqlTable("doc_revisions", {
  id: int("id").autoincrement().primaryKey(),
  docId: int("doc_id")
    .notNull()
    .references(() => documents.id, { onDelete: "cascade" }),
  version: int("version").notNull(),
  contentMd: mediumtext("content_md").notNull(),
  userId: int("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({
  docVersionUq: uniqueIndex("doc_revisions_doc_version_uq").on(t.docId, t.version),
}));

export const docCollaborators = mysqlTable("doc_collaborators", {
  id: int("id").autoincrement().primaryKey(),
  docId: int("doc_id")
    .notNull()
    .references(() => documents.id),
  userId: int("user_id")
    .notNull()
    .references(() => users.id),
  role: mysqlEnum("role", ["owner", "manager", "editor", "reader"]).notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({
  docUserUq: uniqueIndex("doc_collaborators_doc_user_uq").on(t.docId, t.userId),
}));

/** 个人文档的「申请编辑权限」:只读协作者 / 链接读者申请升为可编辑;owner/manager 在站内处理(飞书通知只是附加渠道)。
 *  同一 (文档, 人) 只保留一行:pending → approved(已是可编辑)/ rejected;被拒后可重新申请。 */
export const docAccessRequests = mysqlTable("doc_access_requests", {
  id: int("id").autoincrement().primaryKey(),
  docId: int("doc_id")
    .notNull()
    .references(() => documents.id, { onDelete: "cascade" }),
  userId: int("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  status: mysqlEnum("status", ["pending", "approved", "rejected"]).notNull().default("pending"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  /** 处理人与处理时间(未处理为 null;处理人账号被删则置空) */
  handledBy: int("handled_by").references(() => users.id, { onDelete: "set null" }),
  handledAt: timestamp("handled_at"),
}, (t) => ({
  docUserUq: uniqueIndex("doc_access_requests_doc_user_uq").on(t.docId, t.userId),
  docStatusIdx: index("doc_access_requests_doc_status_idx").on(t.docId, t.status),
}));

export const docAssets = mysqlTable("doc_assets", {
  id: int("id").autoincrement().primaryKey(),
  docId: int("doc_id")
    .notNull()
    .references(() => documents.id),
  assetId: varchar("asset_id", { length: 64 }).notNull(),
  filename: varchar("filename", { length: 255 }).notNull(),
  /** 本地文档中的原相对路径(导出时还原引用) */
  srcPath: varchar("src_path", { length: 1024 }),
  mime: varchar("mime", { length: 127 }).notNull().default("application/octet-stream"),
  sizeInt: int("size_int").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({
  assetIdUq: uniqueIndex("doc_assets_asset_id_uq").on(t.assetId),
}));

export const comments = mysqlTable("comments", {
  id: int("id").autoincrement().primaryKey(),
  docId: int("doc_id")
    .notNull()
    .references(() => documents.id),
  userId: int("user_id")
    .notNull()
    .references(() => users.id),
  body: text("body").notNull(),
  /** 锚定:{ quote, prefix, suffix } 文本三元组(W3C Annotation 简化版) */
  anchorJson: json("anchor_json").notNull(),
  /** 回复:父评论 id(顶层为 null);楼中楼 */
  parentId: int("parent_id"),
  /** 文档更新后锚定文字无法命中 → 标记失效(不删除) */
  mismatch: boolean("mismatch").notNull().default(false),
  resolved: boolean("resolved").notNull().default(false),
  /** 经 MCP(AI)提交的评论:身份仍是 Token 所属用户,但前端显示 AI 徽标 */
  viaAi: boolean("via_ai").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

/** 收藏:个人视角的星标(与协作角色无关,reader 即可收藏),跨设备持久 */
export const docStars = mysqlTable("doc_stars", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  docId: int("doc_id")
    .notNull()
    .references(() => documents.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({
  userDocUq: uniqueIndex("doc_stars_user_doc_uq").on(t.userId, t.docId),
}));

export const usersRelations = relations(users, ({ many }) => ({
  ownedDocuments: many(documents),
  collaborations: many(docCollaborators),
}));

export const knowledgeBasesRelations = relations(knowledgeBases, ({ one, many }) => ({
  owner: one(users, { fields: [knowledgeBases.ownerId], references: [users.id] }),
  members: many(kbMembers),
  folders: many(kbFolders),
  accessRequests: many(kbAccessRequests),
}));

export const kbMembersRelations = relations(kbMembers, ({ one }) => ({
  kb: one(knowledgeBases, { fields: [kbMembers.kbId], references: [knowledgeBases.id] }),
  user: one(users, { fields: [kbMembers.userId], references: [users.id] }),
}));

export const documentsRelations = relations(documents, ({ one, many }) => ({
  owner: one(users, { fields: [documents.ownerId], references: [users.id] }),
  collaborators: many(docCollaborators),
  assets: many(docAssets),
  comments: many(comments),
}));
