import type { AccountSummary, Order, Position } from "@tradedeck/core";
import { useMemo } from "react";
import {
	isStale,
	liveMark,
	marketKey,
	positionKey,
	protectiveLabel,
	sortedPositions,
	splitOrders,
} from "../state/derive.ts";
import {
	clock,
	KIND_LABEL,
	ORDER_STATUS_LABEL,
	ORDER_TYPE_LABEL,
	parseInstrumentId,
	signed,
} from "../state/format.ts";
import { useDeck } from "../state/store.ts";
import { Env, Num, Qty, Side, Stale, Status } from "./bits.tsx";

const NO_ORDERS: readonly Order[] = [];

export function Positions(props: { accounts: readonly AccountSummary[] }) {
	return (
		<section className="sec sec--positions">
			<div className="row">
				<h2 className="eyebrow">Positions</h2>
				<span className="cap">
					TP/SL orders sit on the position they protect
				</span>
			</div>
			<div className="cards">
				{props.accounts.map((a) => (
					<AccountCards key={a.id} account={a} />
				))}
				{props.accounts.map((a) => (
					<PendingCard key={a.id} account={a} />
				))}
			</div>
			<div className="stack stack--4">
				{props.accounts.map((a) => (
					<NoPositionsRow key={a.id} account={a} />
				))}
			</div>
		</section>
	);
}

/** One card per open position of the account, with its TP/SL orders. */
function AccountCards({ account }: { account: AccountSummary }) {
	const data = useDeck((s) => s.data[account.id]);
	const connection = useDeck((s) => s.connection);
	const cards = useMemo(() => {
		if (data === undefined) return [];
		const positions = sortedPositions(data);
		const { attached } = splitOrders(positions, Object.values(data.orders));
		return positions.map((p) => ({
			position: p,
			orders: attached.get(positionKey(p)) ?? NO_ORDERS,
		}));
	}, [data]);
	const stale = isStale(connection, account, data !== undefined);
	return cards.map(({ position, orders }) => (
		<PositionCard
			key={positionKey(position)}
			account={account}
			position={position}
			orders={orders}
			stale={stale}
		/>
	));
}

function Stat(props: { label: string; value: string | null }) {
	return (
		<div className="stat">
			<span className="stat__k">{props.label}</span>
			<Num value={props.value} />
		</div>
	);
}

function PositionCard(props: {
	account: AccountSummary;
	position: Position;
	orders: readonly Order[];
	stale: boolean;
}) {
	const { account, position: p } = props;
	const key = marketKey(account.environment, p.instrumentId);
	const mark = useDeck((s) => s.prices[key]);
	const instrument = useDeck((s) => s.instruments[key]);
	const live = useMemo(() => liveMark(p, mark), [p, mark]);
	const { symbol, kind } = parseInstrumentId(p.instrumentId);
	const pnl = signed(live.unrealizedPnl);
	return (
		<article
			className="card stack focusable"
			aria-label={`${symbol} ${p.side}, ${account.label}`}
			data-account={account.id}
		>
			<div className="row row--3 row--nowrap">
				<Env
					environment={account.environment}
					readOnly={account.environment === "live"}
				/>
				<span className="cap ellipsis">{account.label}</span>
				{props.stale && (
					<>
						<Stale />
						<span className="grow" />
						<Status status={account.status} />
					</>
				)}
			</div>
			<div className="row">
				<span className="sym">{symbol}</span>
				<span className="cap">{KIND_LABEL[kind]}</span>
				<Side side={p.side} />
				<span className="num">{p.leverage}×</span>
				<span className="t-sm t-2">
					{p.marginMode === "cross" ? "Cross" : "Isolated"}
				</span>
				{p.positionSide !== "both" && (
					<span className="cap">{p.positionSide} side</span>
				)}
				<span className="grow" />
				<span className="stack stack--2">
					<span className="cap">
						{instrument === undefined
							? "Unrealized PnL"
							: `Unrealized PnL · ${instrument.settle ?? instrument.quote}`}
					</span>
					<Num value={pnl.text} tone={pnl.tone} lg />
				</span>
			</div>
			<div className="grid2">
				<Stat
					label={
						instrument === undefined ? "Size" : `Size · ${instrument.base}`
					}
					value={p.size}
				/>
				<Stat label="Entry" value={p.entryPrice} />
				<Stat label="Mark" value={live.markPrice} />
				<Stat label="Liq. price" value={p.liquidationPrice} />
			</div>
			<div className="stack stack--3">
				{props.orders.length === 0 ? (
					<span className="cap">No take-profit or stop-loss</span>
				) : (
					props.orders.map((o) => (
						<div
							key={o.venueOrderId}
							className="row row--3 row--nowrap row--top"
						>
							<span className="cap">{protectiveLabel(o.type)}</span>
							<Side side={o.side} />
							<span className="t-sm grow">
								{ORDER_TYPE_LABEL[o.type]} · trigger{" "}
								<Num value={o.triggerPrice} />
								{o.price !== null && (
									<>
										{" "}
										· price <Num value={o.price} />
									</>
								)}{" "}
								· qty <Qty qty={o.qty} /> · filled <Num value={o.filledQty} />
								{o.reduceOnly && " · reduce-only"}
								{o.status !== "new" && ` · ${ORDER_STATUS_LABEL[o.status]}`}
							</span>
						</div>
					))
				)}
			</div>
		</article>
	);
}

const PENDING_STATS = ["Size", "Entry", "Mark", "Liq. price"];

/** An account without a snapshot holds the place of its positions. */
function PendingCard({ account }: { account: AccountSummary }) {
	const hasData = useDeck((s) => s.data[account.id] !== undefined);
	if (hasData) return null;
	return (
		<article
			className="card stack"
			aria-label={`${account.label}, ${account.status}`}
			data-account={account.id}
		>
			<div className="row row--3 row--nowrap">
				<Env
					environment={account.environment}
					readOnly={account.environment === "live"}
				/>
				<span className="cap ellipsis">{account.label}</span>
				<span className="grow" />
				<Status status={account.status} />
			</div>
			<p className="t-2">
				{account.status === "down"
					? "No snapshot yet. Positions appear here once the account connects."
					: "Waiting for the first snapshot. Positions appear here when it arrives."}
			</p>
			<div className="grid2">
				{PENDING_STATS.map((k) => (
					<Stat key={k} label={k} value={null} />
				))}
			</div>
		</article>
	);
}

function NoPositionsRow({ account }: { account: AccountSummary }) {
	const data = useDeck((s) => s.data[account.id]);
	const connection = useDeck((s) => s.connection);
	if (data === undefined || Object.keys(data.positions).length > 0) {
		return null;
	}
	return (
		<div className="empty" data-account={account.id}>
			<Env environment={account.environment} />
			<span className="cap">{account.label}</span>
			{isStale(connection, account, true) && <Stale />}
			<span className="grow" />
			<span className="empty__msg">No open positions</span>
			<span className="cap">
				as of <span className="num">{clock(data.fetchedAt)}</span>
			</span>
		</div>
	);
}
