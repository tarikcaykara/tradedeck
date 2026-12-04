/** The design's small parts: numbers, labels, badges and icons. */
import type {
	AccountStatus,
	Environment,
	OrderSide,
	Position,
} from "@tradedeck/core";
import type { ReactNode } from "react";
import { qtyText, type Tone } from "../state/format.ts";

/** An exact decimal string; a missing value is "—", never 0. */
export function Num(props: {
	value: string | null;
	tone?: Tone;
	lg?: boolean;
}) {
	if (props.value === null) {
		return (
			<span className="num num--missing">
				<span aria-hidden="true">—</span>
				<span className="sr-only">not available</span>
			</span>
		);
	}
	let className = "num";
	if (props.tone === "pos") className += " num--pos";
	if (props.tone === "neg") className += " num--neg";
	if (props.lg) className += " num--lg";
	return <span className={className}>{props.value}</span>;
}

/** An order quantity; "0" closes the whole position and reads as words. */
export function Qty(props: { qty: string }) {
	const text = qtyText(props.qty);
	return text === props.qty ? <Num value={text} /> : <span>{text}</span>;
}

export function Env(props: { environment: Environment; readOnly?: boolean }) {
	if (props.environment === "demo") {
		return <span className="env env--demo">DEMO</span>;
	}
	return (
		<span className="env env--live">
			LIVE
			{props.readOnly && <span className="env__sub"> · READ-ONLY</span>}
		</span>
	);
}

function Icon(props: { children: ReactNode }) {
	return (
		<svg className="icon" viewBox="0 0 12 12" aria-hidden="true">
			{props.children}
		</svg>
	);
}

const RING = (
	<circle
		cx="6"
		cy="6"
		r="3.5"
		fill="none"
		stroke="currentColor"
		strokeWidth="1.5"
	/>
);

const STATUS_ICON: Record<AccountStatus, ReactNode> = {
	live: <circle cx="6" cy="6" r="4" fill="currentColor" />,
	connecting: RING,
	resyncing: (
		<>
			{RING}
			<path d="M6 2.5a3.5 3.5 0 0 1 0 7z" fill="currentColor" />
		</>
	),
	down: (
		<path
			d="M3 3l6 6M9 3l-6 6"
			stroke="currentColor"
			strokeWidth="1.6"
			strokeLinecap="round"
		/>
	),
};

export function Status(props: { status: AccountStatus }) {
	return (
		<span className={`status status--${props.status}`}>
			<Icon>{STATUS_ICON[props.status]}</Icon>
			{props.status}
		</span>
	);
}

export function Stale() {
	return <span className="stale">STALE</span>;
}

/** LONG / BUY point up, SHORT / SELL point down. */
export function Side(props: { side: Position["side"] | OrderSide }) {
	const up = props.side === "long" || props.side === "buy";
	return (
		<span className={`side side--${props.side}`}>
			<Icon>
				<path
					d={up ? "M6 2.5l4 6.5H2z" : "M6 9.5l4-6.5H2z"}
					fill="currentColor"
				/>
			</Icon>
			{props.side.toUpperCase()}
		</span>
	);
}

export function Lock() {
	return (
		<Icon>
			<rect
				x="2.5"
				y="5.5"
				width="7"
				height="5"
				rx="1"
				fill="none"
				stroke="currentColor"
				strokeWidth="1.2"
			/>
			<path
				d="M4 5.5V4a2 2 0 0 1 4 0v1.5"
				fill="none"
				stroke="currentColor"
				strokeWidth="1.2"
			/>
		</Icon>
	);
}
