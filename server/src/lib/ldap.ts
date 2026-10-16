/**
 * LDAP 认证:服务账号 search 用户 DN → 以用户 DN bind 验证密码。
 * 环境变量:LDAP_URL / LDAP_BIND_DN / LDAP_BIND_PASSWORD / LDAP_SEARCH_BASE(见 .env.example)。
 */
import type { Client, SearchEntry } from "ldapjs";
import ldapPkg from "ldapjs";

const createClient = ldapPkg.createClient.bind(ldapPkg);

export type LdapUser = { dn: string; username: string; displayName: string; email: string | null };

type AnyEntry = {
  objectName?: string | null;
  dn?: string;
  pojo?: { objectName?: string; attributes?: { type: string; values?: string | string[] }[] };
  attributes?: { type: string; vals?: string | string[]; values?: string | string[] }[];
  object?: Record<string, unknown>;
};

/** ldapjs 运行时结构在版本间有差异,多层兜底取属性(skill-hub 同款) */
function entryStr(entry: SearchEntry, attr: string): string | undefined {
  const e = entry as unknown as AnyEntry;
  const pojoAttr = e.pojo?.attributes?.find((a) => a.type === attr);
  if (pojoAttr) {
    const v = Array.isArray(pojoAttr.values) ? pojoAttr.values[0] : pojoAttr.values;
    if (typeof v === "string") return v;
  }
  const rawAttr = e.attributes?.find((a) => a.type === attr);
  if (rawAttr) {
    const v = Array.isArray(rawAttr.vals) ? rawAttr.vals[0] : Array.isArray(rawAttr.values) ? rawAttr.values[0] : rawAttr.vals;
    if (typeof v === "string") return v;
  }
  const objVal = e.object?.[attr];
  if (typeof objVal === "string") return objVal;
  return undefined;
}

function entryDn(entry: SearchEntry): string {
  const e = entry as unknown as AnyEntry;
  return e.pojo?.objectName || e.objectName || e.dn || "";
}

export function authenticateLdap(username: string, password: string): Promise<LdapUser | null> {
  return new Promise((resolve) => {
    const client: Client = createClient({ url: process.env.LDAP_URL ?? "ldap://localhost:389" });
    const finish = (v: LdapUser | null): void => {
      client.destroy();
      resolve(v);
    };
    const fail = (why: string): void => {
      console.warn(`[LDAP] ${why}`);
      finish(null);
    };

    client.on("error", (e) => {
      console.warn("[LDAP] client error:", e.message);
    });

    // 1. 服务账号 bind(AD:UPN 形式 bindDn)
    client.bind(process.env.LDAP_BIND_DN ?? "", process.env.LDAP_BIND_PASSWORD ?? "", (svcErr) => {
      if (svcErr) return fail(`service bind failed: ${svcErr.message}`);
      console.log("[LDAP] service bind OK, searching", username);

      // 2. 定位用户(filter 可配:AD 用 sAMAccountName;用户名做 filter 转义)
      const filterTemplate = process.env.LDAP_SEARCH_FILTER ?? "(sAMAccountName={username})";
      const escaped = username.replace(/[\\*()\0]/g, (c) => `\\${c.charCodeAt(0).toString(16).padStart(2, "0")}`);
      const searchOpts = {
        filter: filterTemplate.replace("{username}", escaped),
        scope: "sub" as const,
        attributes: ["cn", "mail"],
      };

      // 3. search
      client.search(process.env.LDAP_SEARCH_BASE ?? "", searchOpts, (err, res) => {
        if (err) return fail(`search init failed: ${err.message}`);
        let entry: SearchEntry | undefined;
        res.on("searchEntry", (e) => {
          entry ??= e;
        });
        res.on("error", (e3) => fail(`search error: ${e3.message}`));
        res.on("end", () => {
          if (!entry) return fail(`no user found for ${username} base=${process.env.LDAP_SEARCH_BASE}`);
          const dn = entryDn(entry);
          if (!dn) return fail("entry has no dn");
          const displayName = entryStr(entry, "cn") ?? username;
          const email = entryStr(entry, "mail") ?? null;

          // 4. 用户 DN bind 验证密码
          client.bind(dn, password, (bindErr) => {
            if (bindErr) return fail(`user bind failed: ${bindErr.message}`);
            finish({ dn, username, displayName, email });
          });
        });
      });
    });
  });
}

