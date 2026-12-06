import {
	formatQuotesForTelegram,
	parseTencentFields,
	QuoteClient,
	toTencentCode,
} from './quote';

const AAPL =
	'200~苹果~AAPL.OQ~345.87~346.85~349.76~34402411~0~0~344.75~40~0~0~0~0~0~0~0~0~345.00~200~0~0~0~0~0~0~0~0~~2026-12-04 16:00:01~-0.98~-0.28~350.92~344.27~USD~34402411~11935005858~0.24~38.52~~38.52~~1.92~50231.08359~50262.45788~Apple Inc.~8.98~360.83~242.57';
const TENCENT =
	'100~腾讯控股~00700~334.400~341.800~339.000~24833868.0~0~0~334.400~0~0~0~0~0~0~0~0~0~334.400~0~0~0~0~0~0~0~0~0~24833868.0~2026/12/04 16:08:18~-7.400~-2.17~346.000~334.200~334.400~24833868.0~8369057535.560~0~12.21~~0~0~3.45~30398.8264~30398.8264~TENCENT~1.59~633.700~333.000';
const USDCNY =
	'310~美元人民币~USDCNY~6.6640~0~20261205025956~6.6601~6.6570~6.6724~6.6570~6.6640~6.6650~0.0039~0.06~0.15~-0.11~-0.13~-0.80~-4.62~7.0722~6.6449~2026-12-04';

describe('toTencentCode', () => {
	it.each([
		['AAPL', 'usAAPL'],
		['brk.b', 'usBRK.B'],
		['SHOP', 'usSHOP'],
		['USB', 'usUSB'],
		['HK00700', 'hk00700'],
		['700', 'hk00700'],
		['0700.HK', 'hk00700'],
		['SH600519', 'sh600519'],
		['600519', 'sh600519'],
		['600519.SS', 'sh600519'],
		['000001', 'sz000001'],
		['SZ000001', 'sz000001'],
	])('stock %s -> %s', (input, expected) => {
		expect(toTencentCode(input, 'stock')).toBe(expected);
	});

	it.each([
		['USDCNY', 'fxUSDCNY'],
		['usd/cny', 'fxUSDCNY'],
		['USDCNY=X', 'fxUSDCNY'],
		['USDMXN', 'fxUSDMXN'],
	])('forex %s -> %s', (input, expected) => {
		expect(toTencentCode(input, 'forex')).toBe(expected);
	});
});

describe('parseTencentFields', () => {
	it('parses a US stock', () => {
		expect(parseTencentFields('usAAPL', 'AAPL', AAPL.split('~'))).toEqual({
			kind: 'stock',
			symbol: 'AAPL',
			name: 'Apple Inc.',
			price: 345.87,
			change: -0.98,
			changePercentage: -0.28,
			dayLow: 344.27,
			dayHigh: 350.92,
			marketCapBillions: 5026.245788,
		});
	});

	it('parses a HK stock with its chinese name', () => {
		const q = parseTencentFields('hk00700', 'HK00700', TENCENT.split('~'))!;
		expect(q.name).toBe('腾讯控股');
		expect(q.price).toBe(334.4);
		expect(q.changePercentage).toBe(-2.17);
	});

	it('parses a forex pair', () => {
		const q = parseTencentFields('fxUSDCNY', 'USDCNY', USDCNY.split('~'))!;
		expect(q).toMatchObject({
			symbol: 'USDCNY',
			price: 6.664,
			change: 0.0039,
			changePercentage: 0.06,
			marketCapBillions: 0,
		});
	});

	it('returns null for truncated data', () => {
		expect(parseTencentFields('usAAPL', 'AAPL', ['1', '2'])).toBeNull();
	});
});

describe('QuoteClient', () => {
	afterEach(() => jest.restoreAllMocks());

	it('batches symbols and reports missing ones as failed', async () => {
		const fetchMock = jest
			.fn()
			.mockResolvedValue(
				new Response(`v_usAAPL="${AAPL}";\nv_fxUSDCNY="${USDCNY}";\n`)
			);
		global.fetch = fetchMock as unknown as typeof fetch;

		const { quotes, failed } = await new QuoteClient().getQuotes(
			['AAPL', 'NOTEXIST'],
			'stock'
		);
		expect(fetchMock).toHaveBeenCalledWith(
			'https://qt.gtimg.cn/utf8/q=usAAPL,usNOTEXIST'
		);
		expect(quotes.map((q) => q.symbol)).toEqual(['AAPL']);
		expect(failed).toEqual(['NOTEXIST']);
	});

	it('fails all symbols on network error', async () => {
		global.fetch = jest
			.fn()
			.mockRejectedValue(new Error('boom')) as unknown as typeof fetch;
		const { quotes, failed } = await new QuoteClient().getQuotes(
			['USDCNY'],
			'forex'
		);
		expect(quotes).toEqual([]);
		expect(failed).toEqual(['USDCNY']);
	});
});

describe('formatQuotesForTelegram', () => {
	it('escapes MarkdownV2 characters and skips market cap for forex', () => {
		const msg = formatQuotesForTelegram('Daily forex Update', [
			parseTencentFields('fxUSDCNY', 'USDCNY', USDCNY.split('~'))!,
		]);
		expect(msg).toContain('Price: `6\\.6640` 🟢 \\(0\\.0039, 0\\.06\\%\\)');
		expect(msg).not.toContain('Market Cap');
	});

	it('includes day range and market cap for stocks', () => {
		const msg = formatQuotesForTelegram('Daily stock Update', [
			parseTencentFields('usAAPL', 'AAPL', AAPL.split('~'))!,
		]);
		expect(msg).toContain('*Apple Inc\\.* \\(AAPL\\)');
		expect(msg).toContain('Day Range: `344\\.27` \\- `350\\.92`');
		expect(msg).toContain('Market Cap: `5026\\.25B`');
	});
});
