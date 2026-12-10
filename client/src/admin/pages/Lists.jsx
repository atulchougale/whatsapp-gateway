import { Link, useSearchParams } from "react-router";
import { Alert, Badge, Card, Empty, Loading, PageHeader, Table, Td } from "../../components/ui";
import { date, dateTime, prettyMobile, rupees } from "../../lib/format";
import { Filter, Pager, SESSION_COLOR, useAdminApi, usePagedList } from "../shared";

const UserLink = ({ user }) =>
  user ? (
    <Link to={`/admin/users/${user.id}`} className="font-medium text-brand-700 hover:underline">
      {user.name}
      <span className="block text-xs font-normal text-slate-400">{prettyMobile(user.mobile)}</span>
    </Link>
  ) : (
    <span className="text-slate-400">Deleted user</span>
  );

function ListCard({ list, filters, head, empty, children }) {
  return (
    <Card title={filters ? <Filter options={filters} value={list.status} onChange={list.setStatus} /> : null}>
      {list.error && <Alert type="error">{list.error.message}</Alert>}
      {list.loading ? (
        <Loading />
      ) : !list.data?.items?.length ? (
        <Empty>{empty}</Empty>
      ) : (
        <>
          <Table head={head}>{children(list.data.items)}</Table>
          <Pager page={list.page} total={list.data.total} onPage={list.setPage} />
        </>
      )}
    </Card>
  );
}

export function Sessions() {
  const list = usePagedList("/admin/whatsapp/sessions");
  return (
    <>
      <PageHeader title="WhatsApp sessions" subtitle="Users' linked numbers." />
      <ListCard list={list} filters={["", "connected", "pairing", "reconnecting", "disconnected", "paused", "logged_out", "mismatch", "idle"]} head={["User", "Phone", "Status", "Live", "Paired", "Problem"]} empty="No sessions.">
        {(items) =>
          items.map((s) => (
            <tr key={s.id}>
              <Td><UserLink user={s.user} /></Td>
              <Td>{s.phone ? prettyMobile(s.phone) : "—"}</Td>
              <Td><Badge color={SESSION_COLOR[s.status]}>{s.status.replace(/_/g, " ")}</Badge></Td>
              <Td>{s.live ? "●" : "○"}</Td>
              <Td>{date(s.pairedAt)}</Td>
              <Td className="max-w-64 truncate text-xs text-slate-500" >{s.pairingLockedUntil ? `QR locked until ${dateTime(s.pairingLockedUntil)}` : s.lastError || ""}</Td>
            </tr>
          ))
        }
      </ListCard>
    </>
  );
}

const MSG_COLOR = { queued: "blue", sending: "blue", sent: "green", failed: "red", cancelled: "gray" };

export function Messages() {
  const [params] = useSearchParams();
  const userId = params.get("userId");
  const list = usePagedList("/admin/messages", { extra: userId ? { userId } : {} });
  return (
    <>
      <PageHeader title="Messages" subtitle="Metadata only. Message text and files are deleted after sending." action={userId && <Link to="/admin/messages" className="text-sm text-brand-700 hover:underline">Show all users</Link>} />
      <ListCard list={list} filters={["", "queued", "sending", "sent", "failed", "cancelled"]} head={["User", "To", "Type", "Status", "Via", "Created", "Sent", "Read"]} empty="No messages.">
        {(items) =>
          items.map((m) => (
            <tr key={m.id}>
              <Td><UserLink user={m.user} /></Td>
              <Td>{prettyMobile(m.to)}</Td>
              <Td className="capitalize">{m.type}</Td>
              <Td><Badge color={MSG_COLOR[m.status]}>{m.status}</Badge>{m.error && <span className="block text-xs text-red-600" title={m.error.message}>{m.error.code}</span>}</Td>
              <Td className="text-xs uppercase text-slate-500">{m.source}</Td>
              <Td>{dateTime(m.createdAt)}</Td>
              <Td>{dateTime(m.sentAt)}</Td>
              <Td>{dateTime(m.readAt)}</Td>
            </tr>
          ))
        }
      </ListCard>
    </>
  );
}

export function Payments() {
  const list = usePagedList("/admin/payments");
  return (
    <>
      <PageHeader title="Payments" />
      <ListCard list={list} filters={["", "paid", "created", "failed"]} head={["Date", "User", "Plan", "Amount", "Status", "Receipt", "Razorpay"]} empty="No payments.">
        {(items) =>
          items.map((p) => (
            <tr key={p.id}>
              <Td>{dateTime(p.paidAt || p.createdAt)}</Td>
              <Td><UserLink user={p.user} /></Td>
              <Td>{p.plan.name}{p.couponCode && <span className="block text-xs text-slate-400">Coupon {p.couponCode}</span>}</Td>
              <Td className="font-medium">{rupees(p.amounts.total / 100)}</Td>
              <Td><Badge color={p.status === "paid" ? "green" : p.status === "failed" ? "red" : "gray"}>{p.status}</Badge>{p.failureReason && <span className="block text-xs text-red-600">{p.failureReason}</span>}</Td>
              <Td>{p.receiptNumber || "—"}</Td>
              <Td className="font-mono text-xs text-slate-500">{p.razorpayPaymentId || p.razorpayOrderId || p.provider}</Td>
            </tr>
          ))
        }
      </ListCard>
    </>
  );
}

export function Subscriptions() {
  const list = usePagedList("/admin/subscriptions");
  return (
    <>
      <PageHeader title="Subscriptions" />
      <ListCard list={list} filters={["", "active", "expired", "cancelled"]} head={["User", "Plan", "From", "Until", "Status", "Source", "Note"]} empty="No subscriptions.">
        {(items) =>
          items.map((s) => (
            <tr key={s.id}>
              <Td><UserLink user={s.user} /></Td>
              <Td className="font-medium">{s.plan.name}</Td>
              <Td>{date(s.startAt)}</Td>
              <Td>{date(s.endAt)}</Td>
              <Td><Badge color={s.isCurrent ? "green" : s.status === "scheduled" ? "blue" : s.status === "cancelled" ? "red" : "gray"}>{s.isCurrent ? `active · ${s.daysLeft}d` : s.status}</Badge></Td>
              <Td>{s.source.replace(/_/g, " ")}</Td>
              <Td className="max-w-48 truncate text-xs text-slate-500">{s.note || ""}</Td>
            </tr>
          ))
        }
      </ListCard>
    </>
  );
}

export function Webhooks() {
  const { data, loading, error } = useAdminApi("/admin/webhook-endpoints");
  const items = data?.items || [];
  return (
    <>
      <PageHeader title="Webhooks" subtitle="All users' webhook URLs. Secrets are never shown here." />
      <Card>
        {error && <Alert type="error">{error.message}</Alert>}
        {loading ? <Loading /> : !items.length ? <Empty>No webhooks.</Empty> : (
          <Table head={["User", "URL", "Events", "Status", "Last success", "Failures"]}>
            {items.map((e) => (
              <tr key={e.id}>
                <Td><UserLink user={e.user} /></Td>
                <Td className="max-w-72 truncate" >{e.url}</Td>
                <Td>{e.events.length}</Td>
                <Td><Badge color={e.isActive ? "green" : "gray"}>{e.isActive ? "active" : "off"}</Badge></Td>
                <Td>{dateTime(e.lastSuccessAt)}</Td>
                <Td className={e.consecutiveFailures ? "text-red-600" : ""}>{e.consecutiveFailures}{e.lastError && <span className="block max-w-48 truncate text-xs">{e.lastError}</span>}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}

export function Audit() {
  const list = usePagedList("/admin/audit-logs", { filterKey: "action" });
  return (
    <>
      <PageHeader title="Audit log" subtitle="Who did what, and when. Kept for security reviews." />
      <ListCard list={list} filters={["", "admin", "user", "api_token", "payment", "subscription", "whatsapp", "webhook", "plan", "coupon", "page", "settings"]} head={["Time", "Action", "By", "Target", "IP", "Details"]} empty="No entries.">
        {(items) =>
          items.map((a) => (
            <tr key={a._id}>
              <Td>{dateTime(a.createdAt)}</Td>
              <Td className="font-mono text-xs">{a.action}</Td>
              <Td>{a.actorId?.name ? <>{a.actorId.name}<span className="block text-xs text-slate-400">{a.actorRole}</span></> : a.actorRole}</Td>
              <Td className="text-xs text-slate-500">{a.targetType ? `${a.targetType}` : "—"}</Td>
              <Td className="font-mono text-xs text-slate-500">{a.ip || "—"}</Td>
              <Td className="max-w-64 truncate font-mono text-xs text-slate-500" >{a.meta ? JSON.stringify(a.meta) : ""}</Td>
            </tr>
          ))
        }
      </ListCard>
    </>
  );
}
