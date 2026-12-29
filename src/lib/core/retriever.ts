import type { Doc, Passage } from './types.ts';

const DIMENSIONS = 512;

const STOP_WORDS = new Set(
	'a about an and are at be by can do does for from how i in is it me of on or the to what when with you'.split(
		' '
	)
);

export type Index = { docs: Doc[]; df: Map<string, number>; vectors: number[][] };

export function tokenize(text: string): string[] {
	return text
		.toLowerCase()
		.split(/[^a-z0-9]+/)
		.filter((token) => token !== '' && !STOP_WORDS.has(token));
}

// 32-bit FNV-1a, folded into the vector's dimensions.
function bucket(token: string): number {
	let hash = 0x811c9dc5;
	for (let i = 0; i < token.length; i++) {
		hash = Math.imul(hash ^ token.charCodeAt(i), 0x01000193);
	}
	return (hash >>> 0) % DIMENSIONS;
}

// A unit-length vector, or undefined when no token is in the corpus.
function vectorOf(tokens: string[], df: Map<string, number>, total: number): number[] | undefined {
	const vector = new Array<number>(DIMENSIONS).fill(0);
	let squares = 0;
	for (const token of tokens) {
		const count = df.get(token);
		if (count === undefined) continue;
		// The square-root weight replaces a logarithm so every browser computes the same bits.
		vector[bucket(token)] += Math.sqrt(total / count);
	}
	for (const weight of vector) squares += weight * weight;
	if (squares === 0) return undefined;
	const length = Math.sqrt(squares);
	return vector.map((weight) => weight / length);
}

export function buildIndex(docs: Doc[]): Index {
	const tokens = docs.map((doc) => tokenize(`${doc.title} ${doc.text}`));
	const df = new Map<string, number>();
	for (const list of tokens) {
		for (const token of new Set(list)) df.set(token, (df.get(token) ?? 0) + 1);
	}
	const empty = new Array<number>(DIMENSIONS).fill(0);
	return { docs, df, vectors: tokens.map((list) => vectorOf(list, df, docs.length) ?? empty) };
}

export function search(index: Index, query: string, k: number): Passage[] {
	const queryVector = vectorOf(tokenize(query), index.df, index.docs.length);
	if (!queryVector) return [];
	return index.docs
		.map((doc, position) => {
			let dot = 0;
			const vector = index.vectors[position];
			for (let i = 0; i < DIMENSIONS; i++) dot += queryVector[i] * vector[i];
			return { id: doc.id, title: doc.title, text: doc.text, score: Math.round(dot * 1e6) / 1e6 };
		})
		.filter((passage) => passage.score > 0)
		.sort((a, b) => {
			if (a.score !== b.score) return a.score > b.score ? -1 : 1;
			return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
		})
		.slice(0, k);
}
