import { useEffect, useState, useCallback } from "react";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import type { ParticipantItem } from "../lib/types";
import { SearchBar } from "../components/ui/SearchBar";
import { FilterPanel } from "../components/ui/FilterPanel";
import { Dropdown } from "../components/ui/Dropdown";
import { Pagination } from "../components/ui/Pagination";
import { ParticipantCard } from "../components/ParticipantCard";
import { LoadingState } from "../components/ui/LoadingState";
import { EmptyState } from "../components/ui/EmptyState";
import { ErrorState } from "../components/ui/ErrorState";

export function PlayersPage() {
  const { user } = useAuth();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [minCfRating, setMinCfRating] = useState("");
  const [minSolved, setMinSolved] = useState("");
  const [sort, setSort] = useState("rating");
  const [page, setPage] = useState(1);

  const [items, setItems] = useState<ParticipantItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadPlayers = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const qs = new URLSearchParams({
        search,
        status,
        minCfRating,
        minSolved,
        sort,
        page: String(page),
        limit: "12",
      });
      const res = await api<{ items: ParticipantItem[]; total: number }>(
        `/api/participants?${qs.toString()}`
      );
      setItems(res.items);
      setTotal(res.total);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Unable to load participants.");
    } finally {
      setLoading(false);
    }
  }, [search, status, minCfRating, minSolved, sort, page]);

  useEffect(() => {
    loadPlayers();
  }, [loadPlayers]);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-medium tracking-tight">Players</h1>
        <p className="text-xs text-[var(--text-muted)]">
          Search, filter, and inspect competitive programming profiles
        </p>
      </div>

      <FilterPanel>
        <SearchBar
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Search name, ID, or handle"
          className="w-full sm:w-64"
        />

        <Dropdown
          label="Status"
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
          options={[
            { value: "", label: "All statuses" },
            { value: "AVAILABLE", label: "Available" },
            { value: "LIVE", label: "Live" },
            { value: "SOLD", label: "Sold" },
            { value: "UNSOLD", label: "Unsold" },
          ]}
        />

        <Dropdown
          label="CF Rating"
          value={minCfRating}
          onChange={(v) => {
            setMinCfRating(v);
            setPage(1);
          }}
          options={[
            { value: "", label: "Any rating" },
            { value: "1400", label: "1400+" },
            { value: "1600", label: "1600+" },
            { value: "1800", label: "1800+" },
            { value: "2000", label: "2000+" },
          ]}
        />

        <Dropdown
          label="Solved"
          value={minSolved}
          onChange={(v) => {
            setMinSolved(v);
            setPage(1);
          }}
          options={[
            { value: "", label: "Any solved" },
            { value: "300", label: "300+" },
            { value: "500", label: "500+" },
            { value: "700", label: "700+" },
          ]}
        />

        <Dropdown
          label="Sort"
          value={sort}
          onChange={(v) => {
            setSort(v);
            setPage(1);
          }}
          options={[
            { value: "rating", label: "Codeforces rating" },
            { value: "highest", label: "Peak rating" },
            { value: "solved", label: "Total solved" },
            { value: "bid", label: "Current bid" },
            { value: "recent", label: "Recently active" },
          ]}
        />
      </FilterPanel>

      {loading ? (
        <LoadingState label="Loading participants" />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void loadPlayers()} />
      ) : items.length === 0 ? (
        <EmptyState title="No matching participants" description="Adjust search or filter criteria." />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((p) => (
              <ParticipantCard key={p.id} participant={p} canBid={user?.role === "OWNER"} />
            ))}
          </div>
          <Pagination page={page} total={total} limit={12} onPageChange={setPage} />
        </>
      )}
    </div>
  );
}
