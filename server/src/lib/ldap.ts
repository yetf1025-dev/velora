/**
 * LDAP 认证:服务账号 search 用户 DN → 以用户 DN bind 验证密码。
 * 环境变量:LDAP_URL / LDAP_BIND_DN / LDAP_BIND_PASSWORD / LDAP_SEARCH_BASE(见 .env.example)。
 */
import type { Client, SearchEntry } from "ldapjs";
import ldapPkg from "ldapjs";

const createClient = ldapPkg.createClient.bind(ldapPkg);

export type LdapUser = { dn: string; username: string; displayName: string; email: string | null };

function entryStr(entry: SearchEntry, attr: string): string | undefined {
  const vals = entry.attributes.find((a) => a.type === attr)?.vals;
  const v = Array.isArray(vals) ? vals[0] : vals;
  return typeof v === "string" ? v : undefined;
}

export function authenticateLdap(username: string, password: string): Promise<LdapUser | null> {
  return new Promise((resolve) => {
    const client: Client = createClient({ url: process.env.LDAP_URL ?? "ldap://localhost:389" });
    const finish = (v: LdapUser | null): void => {
      client.destroy();
      resolve(v);
    };
    const fail = (): void => finish(null);

    // AD 环境用 sAMAccountName(配置化:LDAP_SEARCH_FILTER,含 {username} 占位)
    const filterTemplate = process.env.LDAP_SEARCH_FILTER ?? "(sAMAccountName={username})";
    const escaped = username.replace(/[\\*()\0]/g, (c) => `\\${c.charCodeAt(0).toString(16).padStart(2, "0")}`);
    const searchOpts = {
      filter: filterTemplate.replace("{username}", escaped),
      scope: "sub" as const,
      attributes: ["cn", "mail"],
    };

    client.search(process.env.LDAP_SEARCH_BASE ?? "", searchOpts, (err, res) => {
      if (err) return fail();
      let entry: SearchEntry | undefined;
      res.on("searchEntry", (e) => {
        entry ??= e;
      });
      res.on("error", fail);
      res.on("end", () => {
        if (!entry) return fail();
        const dn = entry.objectName ?? entry.dn;
        if (typeof dn !== "string" || dn === "") return fail();
        const displayName = entryStr(entry, "cn") ?? username;
        const email = entryStr(entry, "mail") ?? null;
        // 服务账号 search 只定位 DN;真实密码验证走用户 bind
        client.bind(dn, password, (bindErr) => {
          if (bindErr) return fail();
          finish({ dn, username, displayName, email });
        });
      });
    });

    client.on("error", fail);
  });
}
