// The database in a SQLite file, with node:sqlite, in the shape of D1 that the server uses.

import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { SqlDatabase, SqlStatement } from "../platform.ts";

// NOTE: Vite bundles the migrations, which D1 applies with `cf d1 migrations apply`, into the server.
const MIGRATIONS = import.meta.glob<string>("../../../migrations/*.sql", {
	query: "?raw",
	import: "default",
	eager: true,
});

// D1 takes booleans as 1 and 0, which node:sqlite does not take.
function toSqlValue(value: unknown): SQLInputValue {
	if (value === undefined) return null;
	if (typeof value === "boolean") return value ? 1 : 0;
	return value as SQLInputValue;
}

class Statement implements SqlStatement {
	readonly #database: DatabaseSync;
	readonly #query: string;
	readonly #values: SQLInputValue[];

	constructor(database: DatabaseSync, query: string, values: SQLInputValue[] = []) {
		this.#database = database;
		this.#query = query;
		this.#values = values;
	}

	bind(...values: unknown[]): SqlStatement {
		return new Statement(this.#database, this.#query, values.map(toSqlValue));
	}

	async first<Row>(): Promise<Row | null> {
		return this.firstSync<Row>();
	}

	async all<Row>(): Promise<{ results: Row[] }> {
		return { results: this.allSync<Row>() };
	}

	async run(): Promise<{ meta: { changes: number } }> {
		return { meta: { changes: this.runSync() } };
	}

	firstSync<Row>(): Row | null {
		return (this.#database.prepare(this.#query).get(...this.#values) as Row | undefined) ?? null;
	}

	allSync<Row>(): Row[] {
		return this.#database.prepare(this.#query).all(...this.#values) as Row[];
	}

	runSync(): number {
		return Number(this.#database.prepare(this.#query).run(...this.#values).changes);
	}
}

export class SqliteDatabase implements SqlDatabase {
	readonly connection: DatabaseSync;

	// `path` is a file, or ":memory:".
	constructor(path: string) {
		this.connection = new DatabaseSync(path);
		this.connection.exec("PRAGMA journal_mode = WAL");
	}

	prepare(query: string): SqlStatement {
		return new Statement(this.connection, query);
	}

	async batch(statements: SqlStatement[]): Promise<{ results: unknown[]; meta: { changes: number } }[]> {
		return this.transaction(() =>
			statements.map((statement) => {
				if (!(statement instanceof Statement)) throw new Error("The statement is not of this database");
				// NOTE: all() runs a statement that changes rows too. changes() would tell the last change of an earlier
				// statement after a SELECT, so the rows that this one changed are the difference of total_changes().
				const before = this.#totalChanges();
				const results = statement.allSync();
				return { results, meta: { changes: this.#totalChanges() - before } };
			}),
		);
	}

	#totalChanges(): number {
		return (this.connection.prepare("SELECT total_changes() AS changes").get() as { changes: number }).changes;
	}

	transaction<Result>(body: () => Result): Result {
		this.connection.exec("BEGIN");
		try {
			const result = body();
			this.connection.exec("COMMIT");
			return result;
		} catch (error) {
			this.connection.exec("ROLLBACK");
			throw error;
		}
	}

	// Applies the migrations in migrations/ that the database does not have yet, in the order of their names.
	migrate(): void {
		this.connection.exec("CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)");
		const applied = new Set(
			(this.connection.prepare("SELECT name FROM migrations").all() as { name: string }[]).map((row) => row.name),
		);
		for (const [path, sql] of Object.entries(MIGRATIONS).sort(([a], [b]) => a.localeCompare(b))) {
			const name = path.slice(path.lastIndexOf("/") + 1);
			if (applied.has(name)) continue;
			this.transaction(() => {
				this.connection.exec(sql);
				this.connection.prepare("INSERT INTO migrations (name, applied_at) VALUES (?, ?)").run(name, Date.now());
			});
		}
	}
}
