// Market quotes from Tencent Finance (qt.gtimg.cn). It is free and requires no
// API key, and covers US stocks, HK stocks, A-shares and forex pairs.
//
// The response is plain text, one line per symbol:
//   v_usAAPL="200~苹果~AAPL.OQ~345.87~346.85~...";
// Fields are separated by `~`. Symbols that don't exist are simply omitted.

const QUOTE_API = 'https://qt.gtimg.cn/utf8/q=';

export type QuoteKind = 'stock' | 'forex';

export interface Quote {
	kind: QuoteKind;
	symbol: string;
	name: string;
	price: number;
	change: number;
	changePercentage: number;
	dayLow: number;
	dayHigh: number;
	// market cap in billions of the local currency, 0 if unknown (e.g. forex).
	marketCapBillions: number;
}

/**
 * Converts a user-facing symbol into a Tencent quote code.
 *
 * stock:
 *   AAPL, BRK.B            -> usAAPL, usBRK.B
 *   HK00700, 700, 0700.HK  -> hk00700
 *   SH600519, 600519       -> sh600519
 *   SZ000001, 000001       -> sz000001
 * forex:
 *   USDCNY, USD/CNY        -> fxUSDCNY
 */
export function toTencentCode(symbol: string, kind: QuoteKind): string {
	const s = symbol.trim().toUpperCase();
	if (kind === 'forex') {
		return `fx${s.replace(/=X$/, '').replace('/', '')}`;
	}

	let m = s.match(/^(SH|SZ|BJ)(\d{6})$/) || s.match(/^(\d{6})\.(SH|SS|SZ|BJ)$/);
	if (m) {
		const [prefix, digits] = /^\d/.test(m[1]) ? [m[2], m[1]] : [m[1], m[2]];
		return `${prefix === 'SS' ? 'sh' : prefix.toLowerCase()}${digits}`;
	}
	if (/^\d{6}$/.test(s)) {
		if (/^[569]/.test(s)) return `sh${s}`;
		if (/^[48]/.test(s)) return `bj${s}`;
		return `sz${s}`;
	}

	m = s.match(/^HK(\d{1,5})$/) || s.match(/^(\d{1,5})(?:\.HK)?$/);
	if (m) {
		return `hk${m[1].padStart(5, '0')}`;
	}

	return `us${s}`;
}

function num(v: string | undefined): number {
	const n = Number.parseFloat(v ?? '');
	return Number.isFinite(n) ? n : 0;
}

/**
 * Parses the fields of a single Tencent quote line.
 */
export function parseTencentFields(
	code: string,
	symbol: string,
	f: string[]
): Quote | null {
	if (code.startsWith('fx')) {
		// 0:type 1:name 2:code 3:price 6:prev close 8:high 9:low 12:change 13:change%
		if (f.length < 14) return null;
		return {
			kind: 'forex',
			symbol: f[2] || symbol,
			name: f[1] || symbol,
			price: num(f[3]),
			change: num(f[12]),
			changePercentage: num(f[13]),
			dayLow: num(f[9]),
			dayHigh: num(f[8]),
			marketCapBillions: 0,
		};
	}

	// 1:name 2:code 3:price 4:prev close 31:change 32:change% 33:high 34:low
	// 45:total market cap (in 100 millions) 46:english name (US / HK only)
	if (f.length < 46) return null;
	const isUS = code.startsWith('us');
	return {
		kind: 'stock',
		symbol,
		name: (isUS && f[46]) || f[1] || symbol,
		price: num(f[3]),
		change: num(f[31]),
		changePercentage: num(f[32]),
		dayLow: num(f[34]),
		dayHigh: num(f[33]),
		marketCapBillions: num(f[45]) / 10,
	};
}

export class QuoteClient {
	/**
	 * Fetches quotes for multiple symbols in a single request.
	 * @returns the fetched quotes in the order of input, and the symbols that failed.
	 */
	async getQuotes(
		symbols: string[],
		kind: QuoteKind
	): Promise<{ quotes: Quote[]; failed: string[] }> {
		const codes = symbols.map((s) => toTencentCode(s, kind));
		const url = QUOTE_API + codes.map(encodeURIComponent).join(',');

		let body = '';
		try {
			const response = await fetch(url);
			body = await response.text();
			if (!response.ok) {
				console.error(`Quote API HTTP error: ${response.status} - ${body}`);
				return { quotes: [], failed: symbols };
			}
		} catch (error) {
			console.error('Error fetching quotes:', error);
			return { quotes: [], failed: symbols };
		}

		const lines = new Map<string, string[]>();
		for (const m of body.matchAll(/v_([^=\s]+)="([^"]*)"/g)) {
			lines.set(m[1], m[2].split('~'));
		}

		const quotes: Quote[] = [];
		const failed: string[] = [];
		symbols.forEach((symbol, i) => {
			const fields = lines.get(codes[i]);
			const quote = fields && parseTencentFields(codes[i], symbol, fields);
			if (quote && quote.price > 0) {
				quotes.push(quote);
			} else {
				console.warn(`No quote returned for ${symbol} (${codes[i]})`);
				failed.push(symbol);
			}
		});
		return { quotes, failed };
	}
}

/**
 * Formats quotes into a Telegram MarkdownV2 message.
 */
export function formatQuotesForTelegram(
	description: string,
	data: Quote[]
): string {
	if (!data || data.length === 0) {
		return 'No data available or fetched.';
	}

	const messageParts: string[] = [];
	messageParts.push(`*${escapeMarkdownV2(description)}:*`);
	messageParts.push('`---------------------------`'); // Visual separator

	data.forEach((item) => {
		const sign = item.change >= 0 ? '🟢' : '🔴';
		// forex moves are tiny, keep more decimals for them.
		const digits = item.kind === 'forex' && item.price < 100 ? 4 : 2;
		const changeStr = escapeMarkdownV2(item.change.toFixed(digits));
		const percentageStr = escapeMarkdownV2(item.changePercentage.toFixed(2));
		const escapedName = escapeMarkdownV2(item.name);
		const escapedSymbol = escapeMarkdownV2(item.symbol);
		const escapedPrice = escapeMarkdownV2(item.price.toFixed(digits));

		messageParts.push(`*${escapedName}* \\(${escapedSymbol}\\)`);
		messageParts.push(
			`  Price: \`${escapedPrice}\` ${sign} \\(${changeStr}, ${percentageStr}\\%\\)`
		);

		// the day range and market cap only make sense for stocks / ETFs.
		if (item.kind === 'stock' && item.dayHigh > 0) {
			const escapedDayLow = escapeMarkdownV2(item.dayLow.toFixed(2));
			const escapedDayHigh = escapeMarkdownV2(item.dayHigh.toFixed(2));
			messageParts.push(
				`  Day Range: \`${escapedDayLow}\` \\- \`${escapedDayHigh}\``
			);
		}
		if (item.kind === 'stock' && item.marketCapBillions > 0) {
			const escapedMarketCap = escapeMarkdownV2(
				item.marketCapBillions.toFixed(2)
			);
			messageParts.push(`  Market Cap: \`${escapedMarketCap}B\``);
		}

		messageParts.push(''); // Empty line for spacing between symbols
	});

	return messageParts.join('\n');
}

function escapeMarkdownV2(text: string | number): string {
	// These characters must be escaped when not part of formatting.
	return String(text).replace(/([_*\[\]()~`>#+\-=|{}.!\\])/g, '\\$1');
}
