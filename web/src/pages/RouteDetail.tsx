import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { shouldLoadHolds, useCircuits, useHolds, useRouteDetail, useRouteLogs, useRoutes, useWallDetail } from "../lib/hooks/queries";
import { useCreateCircuit, useCreateClimbLog, useDeleteClimbLog, useDeleteRoute, useDeleteRouteRating, useSetRouteRating, useToggleCircuitRoute, useUpdateClimbLog } from "../lib/hooks/mutations";
import type { Circuit, ClimbLog } from "../lib/api/types";
import { formatCalendarDate } from "../lib/climbLogs";
import ClimbLogForm from "../components/ClimbLogForm";
import ActivityFeed from "../components/ActivityFeed";
import BetaVideos from "../components/BetaVideos";
import FilterDrawer from "../components/FilterDrawer";
import CircuitForm, { CircuitBadge, type CircuitFormValues } from "../components/CircuitForm";
import StarRating from "../components/StarRating";
import { getGradeColorStyle } from "../lib/grades";
import { parseRouteTags } from "../lib/routeTags";
import { applyCircuit, filterAndSortRoutes, parseRouteFilters, parseRouteSort } from "../lib/routeFilters";
import { useAuthStore } from "../lib/store/auth";
import HoldOverlay from "../components/HoldOverlay";
import RouteTags from "../components/RouteTags";
import WallImage from "../components/WallImage";
import styles from "./RouteDetail.module.css";
import RouteList from "./RouteList";

function CircuitToggle({ circuit, wallId, routeId }: { circuit: Circuit; wallId: string; routeId: string }) {
  const toggle = useToggleCircuitRoute(wallId, circuit.id);
  const included = circuit.route_ids.includes(routeId);
  return <label style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 0" }}><input type="checkbox" checked={included} disabled={toggle.isPending} onChange={(event) => toggle.mutate({ route_id: routeId, included: event.target.checked })} /><CircuitBadge circuit={circuit} /></label>;
}

export default function RouteDetailPage() {
  const { routeId = "" } = useParams();
  const [params] = useSearchParams();
  const wallId = params.get("wallId") ?? "";
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const userId = useAuthStore((s) => s.userId);

  const routeQuery = useRouteDetail(routeId, wallId);
  const routesQuery = useRoutes(wallId);
  const circuitsQuery = useCircuits(wallId);
  const wallQuery = useWallDetail(wallId);
  const holdsEnabled = shouldLoadHolds(wallQuery.data?.detection_status, wallQuery.data?.user_role);
  const holdsQuery = useHolds(wallId, holdsEnabled);
  const logsQuery = useRouteLogs(routeId, wallId);
  const [addingLog, setAddingLog] = useState(false);
  const [editingLog, setEditingLog] = useState<ClimbLog | null>(null);
  const [logDrawerOpen, setLogDrawerOpen] = useState(false);
  const [ratingDrawerOpen, setRatingDrawerOpen] = useState(false);
  const [circuitDrawerOpen, setCircuitDrawerOpen] = useState(false);
  const [creatingCircuit, setCreatingCircuit] = useState(false);
  const logTriggerRef = useRef<HTMLButtonElement>(null);
  const ratingTriggerRef = useRef<HTMLButtonElement>(null);
  const circuitTriggerRef = useRef<HTMLButtonElement>(null);

  const routeData = routeQuery.data;
  const wall = wallQuery.data;
  const allHolds = holdsEnabled ? holdsQuery.data : undefined;

  const visibleHoldIds = useMemo(
    () => routeData?.is_legacy
      ? routeData.active_hold_ids ?? []
      : routeData?.hold_ids ?? [],
    [routeData],
  );
  const visibleHoldRoles = useMemo(
    () => routeData?.is_legacy
      ? routeData.active_hold_roles ?? null
      : routeData?.hold_roles ?? null,
    [routeData],
  );
  const routeHoldIds = useMemo(() => new Set(visibleHoldIds), [visibleHoldIds]);
  const routeHolds = useMemo(
    () => (allHolds ?? []).filter((h) => routeHoldIds.has(h.id)),
    [allHolds, routeHoldIds],
  );

  const createLog = useCreateClimbLog(wallId, routeId);
  const updateLog = useUpdateClimbLog(wallId, routeId);
  const deleteLog = useDeleteClimbLog(wallId, routeId);
  const deleteRoute = useDeleteRoute(wallId, routeId);
  const setRating = useSetRouteRating(wallId, routeId);
  const deleteRating = useDeleteRouteRating(wallId, routeId);
  const history = logsQuery.data ?? [];
  const logSubmitting = createLog.isPending || updateLog.isPending;
  const resetRoute = Boolean(routeData?.is_legacy || routeData?.status === "draft");
  const submitLog = async (input: { outcome: "attempt" | "send" | "flash"; climbed_on: string; notes: string | null }) => {
    if (editingLog) { await updateLog.mutateAsync({ ...input, logId: editingLog.id }); setEditingLog(null); }
    else { await createLog.mutateAsync(input); setAddingLog(false); setLogDrawerOpen(false); }
  };
  const removeLog = async (log: ClimbLog) => {
    if (!window.confirm(`Delete this ${log.outcome} entry?`)) return;
    try { await deleteLog.mutateAsync(log.id); } catch { /* The mutation error is rendered below the form. */ }
  };

  const isLoading = routeQuery.isLoading || wallQuery.isLoading || holdsQuery.isLoading;
  const routes = routesQuery.data ?? [];
  const circuits = circuitsQuery.data ?? [];
  const routeFilters = parseRouteFilters(params);
  const routeSort = parseRouteSort(params);
  const createCircuit = useCreateCircuit(wallId);
  const returnToCircuitList = () => {
    createCircuit.reset();
    setCreatingCircuit(false);
  };
  const openCircuitCreate = () => {
    createCircuit.reset();
    setCreatingCircuit(true);
  };
  const closeCircuitDrawer = () => {
    returnToCircuitList();
    setCircuitDrawerOpen(false);
  };
  const submitCircuit = async (values: CircuitFormValues) => {
    try {
      await createCircuit.mutateAsync({ ...values, is_shared: false, route_ids: [routeId] });
      returnToCircuitList();
    } catch {
      // The mutation error is rendered in the drawer.
    }
  };
  const allRouteHolds = allHolds ?? [];
  const imageUrl = wall?.image?.image_url ?? null;

  const fallbackParams = new URLSearchParams(params);
  fallbackParams.delete("wallId");
  fallbackParams.delete("from");
  fallbackParams.delete("gymSlug");
  fallbackParams.delete("tag");
  for (const tag of parseRouteTags(params.getAll("tag"))) fallbackParams.append("tag", tag);
  const backUrl = params.get("from") === "circuits"
    ? `/circuits?${new URLSearchParams({ wallId })}`
    : params.get("from") === "logbook"
      ? "/logbook"
      : `/walls/${wallId}?${fallbackParams}`;

  const removeRoute = async () => {
    if (!window.confirm(`Delete "${routeData?.name ?? "this climb"}"? All sends, ratings, beta videos, and circuit memberships on this climb will be permanently deleted.`)) return;
    try {
      await deleteRoute.mutateAsync();
      navigate(backUrl, { replace: true });
      queryClient.removeQueries({ queryKey: ["route-detail", routeId] });
    } catch {
      // The mutation error is rendered below the delete button.
    }
  };

  const editRoute = () => {
    const search = new URLSearchParams({
      editRouteId: routeId,
      editHoldIds: JSON.stringify(visibleHoldIds),
      editHoldRoles: visibleHoldRoles ? JSON.stringify(visibleHoldRoles) : "",
      editName: routeData?.name ?? "",
      editGrade: routeData?.grade ?? "",
      editDescription: routeData?.description ?? "",
      editTags: JSON.stringify(parseRouteTags(routeData?.tags)),
    });
    navigate(`/walls/${wallId}?${search}`);
  };

  const selectedCircuit = circuits.find((circuit) => circuit.id === routeFilters.circuit);
  const circuitRouteIds = selectedCircuit?.route_ids ?? [];
  const currentCircuitIndex = circuitRouteIds.indexOf(routeId);
  const circuitNavigation = params.get("from") === "circuits" && Boolean(selectedCircuit) && currentCircuitIndex >= 0;
  const listedRoutes = filterAndSortRoutes(
    selectedCircuit ? applyCircuit(routes, selectedCircuit.route_ids) : routes,
    routeFilters,
    routeSort,
  );
  const currentRouteIndex = listedRoutes.findIndex((route) => route.id === routeId);
  const navigationIndex = circuitNavigation ? currentCircuitIndex : currentRouteIndex;
  const navigationCount = circuitNavigation ? circuitRouteIds.length : listedRoutes.length;
  const showClimbNavigation = circuitNavigation || (listedRoutes.length > 1 && currentRouteIndex >= 0);
  const moveClimb = (offset: number) => {
    const nextIndex = circuitNavigation
      ? navigationIndex + offset
      : (navigationIndex + offset + navigationCount) % navigationCount;
    const nextId = circuitNavigation ? circuitRouteIds[nextIndex] : listedRoutes[nextIndex]?.id;
    if (nextId) navigate(`/routes/${nextId}?${new URLSearchParams(params)}`);
  };
  const sendCount = routeData?.send_count ?? 0;
  const ratingSummary = routeData?.rating_average == null
    ? "Unrated"
    : `★ ${routeData.rating_average.toFixed(1)} (${routeData.rating_count ?? 0})`;
  const isAuthor = routeData?.created_by === userId;
  const canDelete = isAuthor || wall?.user_role === "setter" || wall?.user_role === "admin";

  return (
    <div className={`screen ${styles.screen}`}>
      <header className="header">
        <Link className={`btn btn-ghost ${styles.side}`} to={backUrl}>
          {"< Back"}
        </Link>
        <h1 className={styles.title}>{routeData?.name ?? "Route"}</h1>
        {isAuthor ? (
          <button
            type="button"
            className={`btn btn-ghost ${styles.editIconButton}`}
            onClick={editRoute}
            aria-label="Edit route"
            title="Edit route"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 20h9" />
              <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L8 18l-4 1 1-4Z" />
            </svg>
          </button>
        ) : (
          <span className={styles.side} />
        )}
      </header>

      <main className={`content ${styles.layout}`}>
        <aside className={styles.climbSidebar} aria-label="Available climbs">
          <h2 className={styles.sidebarTitle}>Climbs</h2>
          {routesQuery.isLoading ? (
            <div className={styles.sidebarLoader}>
              <div className="spinner" />
            </div>
          ) : routesQuery.isError && !routesQuery.data ? (
            <p className="error-text">{routesQuery.error.message}</p>
          ) : (
            <RouteList
              routes={routes}
              holds={allRouteHolds}
              imageUrl={imageUrl}
              wallId={wallId}
              selectedRouteId={routeId}
              circuits={circuits}
              circuitsLoaded={circuitsQuery.isSuccess}
            />
          )}
        </aside>
        <section className={styles.body} aria-label="Selected climb details">
          {isLoading ? (
            <div className={styles.loader}>
              <div className="spinner" />
            </div>
          ) : routeQuery.isError && !routeQuery.data ? (
            <p className={`error-text ${styles.centered}`}>{routeQuery.error.message}</p>
          ) : (
            <>
              <div className={styles.aboveFold}>
                {routeData?.is_legacy && (
                  <div className={styles.legacyBanner}>This climb was archived when the wall was reset</div>
                )}
  
                <div className={styles.metaSection}>
                  <div className={styles.metaRow}>
                    {routeData?.grade && (
                      <span className={`${styles.pill} ${styles.gradeBadge}`} style={getGradeColorStyle(routeData.grade)}>
                        {routeData.grade}
                      </span>
                    )}
                    {routeData?.is_legacy && <span className={`${styles.pill} ${styles.resetBadge}`}>Reset</span>}
                    {routeData?.progress === "projects" && <span className={`${styles.pill} ${styles.projectBadge}`}>Projects</span>}
                    {routeData?.has_sent && <span className={`${styles.pill} ${styles.sentBadge}`}>Sent</span>}
                    {routeData?.has_flashed && <span className={`${styles.pill} ${styles.flashBadge}`}>Flashed</span>}
                    <RouteTags tags={routeData?.tags} inline />
                  </div>
                  <div className={styles.metaStats}>
                    {sendCount} send{sendCount !== 1 ? "s" : ""} · {routeHolds.length} hold{routeHolds.length !== 1 ? "s" : ""} · {ratingSummary}
                  </div>
                  <div className={`${styles.metaActions} ${styles.actionBar} ${routeData?.status === "published" ? "" : styles.actionBarSingle}`}>
                    <button
                      ref={logTriggerRef}
                      type="button"
                      className={`btn btn-primary ${styles.metaAction}`}
                      onClick={() => { setEditingLog(null); setAddingLog(!resetRoute); setLogDrawerOpen(true); }}
                      title={resetRoute ? "View and edit existing climb history" : undefined}
                    >
                      {resetRoute ? "Your history" : "Log climb"}
                    </button>
                    {routeData?.status === "published" && <button ref={circuitTriggerRef} type="button" className={`btn btn-ghost ${styles.metaAction}`} onClick={() => setCircuitDrawerOpen(true)}>Circuits</button>}
                    {routeData?.status === "published" && (
                      <button
                        ref={ratingTriggerRef}
                        type="button"
                        className={`btn btn-ghost ${styles.metaAction}`}
                        onClick={() => setRatingDrawerOpen(true)}
                        aria-label={routeData.my_rating == null ? "Rate this climb" : `Your rating: ${routeData.my_rating} out of 5`}
                      >
                        {routeData.my_rating == null ? "Rate" : `Rated ★ ${routeData.my_rating}`}
                      </button>
                    )}
                  </div>
                </div>
                {routeData?.description && <p className={styles.description}>{routeData.description}</p>}
  
                <div className={styles.imageContainer}>
                  {wall?.image ? (
                    <WallImage src={wall.image.image_url} fitContainer>
                      {routeHolds.length > 0 && (
                        <HoldOverlay
                          holds={routeHolds}
                          selectedIds={routeHoldIds}
                          onToggle={() => {}}
                          mode="view"
                          holdRoles={visibleHoldRoles}
                        />
                      )}
                    </WallImage>
                  ) : (
                    <div className={styles.noImage}>No wall image</div>
                  )}
                  {showClimbNavigation && <nav className={styles.climbNavigation} aria-label={circuitNavigation ? `${selectedCircuit?.name} circuit navigation` : "Climb navigation"}>
                    <button type="button" className={`btn btn-ghost ${styles.climbNavigationButton}`} aria-label="Previous climb" title="Previous climb" disabled={circuitNavigation && navigationIndex === 0} onClick={() => moveClimb(-1)}>←</button>
                    <div className={styles.navigationInfo}>
                      {circuitNavigation && selectedCircuit && <CircuitBadge circuit={selectedCircuit} />}
                      <span>{navigationIndex + 1} of {navigationCount}</span>
                    </div>
                    <button type="button" className={`btn btn-ghost ${styles.climbNavigationButton}`} aria-label="Next climb" title="Next climb" disabled={circuitNavigation && navigationIndex === navigationCount - 1} onClick={() => moveClimb(1)}>→</button>
                  </nav>}
                </div>
              </div>

              <section className={styles.activitySection} aria-label="Activity">
                <h2>Activity</h2>
                <ActivityFeed wallId={wallId} routeId={routeId} showRoute={false} />
              </section>

              <section className={styles.betaSection} aria-label="Beta videos">
                <BetaVideos wallId={wallId} routeId={routeId} />
              </section>

              {canDelete && <>
                {deleteRoute.error && <p className="error-text" role="alert">{deleteRoute.error.message}</p>}
                <button type="button" className={`btn btn-ghost ${styles.deleteRoute}`} onClick={() => void removeRoute()} disabled={deleteRoute.isPending}>
                  {deleteRoute.isPending ? "Deleting…" : "Delete climb"}
                </button>
              </>}

              <FilterDrawer open={circuitDrawerOpen} title={creatingCircuit ? "New circuit" : "Circuits"} onBack={creatingCircuit ? returnToCircuitList : undefined} onClose={closeCircuitDrawer} triggerRef={circuitTriggerRef} showFooter={false}>
                {creatingCircuit ? (
                  <section className={styles.drawerSection} aria-label="Create a circuit">
                    <CircuitForm submitLabel="Create" pending={createCircuit.isPending} onSubmit={submitCircuit} onCancel={returnToCircuitList} />
                    {createCircuit.error && <p className="error-text" role="alert">{createCircuit.error.message}</p>}
                  </section>
                ) : (
                  <section className={styles.drawerSection} aria-label="Add route to a circuit">
                    {circuits.filter((circuit) => circuit.is_owner).map((circuit) => <CircuitToggle key={circuit.id} circuit={circuit} wallId={wallId} routeId={routeId} />)}
                    <button type="button" className="btn btn-primary" onClick={openCircuitCreate}>+ New circuit</button>
                    <Link to={`/circuits?${new URLSearchParams({ wallId })}`}>Manage circuits</Link>
                    {createCircuit.error && <p className="error-text" role="alert">{createCircuit.error.message}</p>}
                  </section>
                )}
              </FilterDrawer>

              <FilterDrawer
                open={ratingDrawerOpen}
                title="Community rating"
                onClose={() => setRatingDrawerOpen(false)}
                triggerRef={ratingTriggerRef}
                showFooter={false}
              >
                <section className={styles.drawerSection} aria-label="Community rating details">
                  <p className={styles.ratingSummary}>
                    {routeData?.rating_average == null ? "Unrated" : `★ ${routeData.rating_average.toFixed(1)} out of 5`}
                    <span> · {routeData?.rating_count ?? 0} vote{routeData?.rating_count === 1 ? "" : "s"}</span>
                  </p>
                  {routeData?.status === "published" && <>
                    <StarRating value={routeData.my_rating ?? null} disabled={setRating.isPending || deleteRating.isPending} onChange={(stars) => setRating.mutate(stars)} />
                    {routeData.my_rating != null && <button type="button" className={`btn btn-ghost ${styles.clearRating}`} onClick={() => deleteRating.mutate()} disabled={setRating.isPending || deleteRating.isPending}>Clear rating</button>}
                    {(setRating.error || deleteRating.error) && <p className="error-text" role="alert">{setRating.error?.message ?? deleteRating.error?.message}</p>}
                  </>}
                </section>
              </FilterDrawer>

              <FilterDrawer
                open={logDrawerOpen}
                title={resetRoute ? "Your history" : "Climb activity"}
                onClose={() => setLogDrawerOpen(false)}
                triggerRef={logTriggerRef}
                showFooter={false}
              >
                <section className={styles.drawerSection} aria-label="Your climb history">
                  {resetRoute && <p className={styles.historyHint}>New activity is disabled for draft or reset climbs; existing entries can still be corrected.</p>}
                  {logsQuery.isLoading && <div className={styles.historyLoading}><div className="spinner" /></div>}
                  {logsQuery.isError && <p className="error-text" role="alert">{logsQuery.error.message}</p>}
                  {addingLog && !resetRoute && <ClimbLogForm key="new" history={history} submitting={logSubmitting} onSubmit={submitLog} onCancel={() => { setAddingLog(false); setLogDrawerOpen(false); }} />}
                  {deleteLog.error && <p className="error-text" role="alert">{deleteLog.error.message}</p>}
                  {!logsQuery.isLoading && !logsQuery.isError && history.length === 0 && !addingLog && <p className={styles.historyHint}>No activity logged yet.</p>}
                  {history.length > 0 && <ul className={styles.historyList}>
                    {history.map((log) => <li key={log.id} className={styles.historyEntry}>
                      {editingLog?.id === log.id ? <ClimbLogForm key={log.id} history={history} initial={log} submitting={logSubmitting} onSubmit={submitLog} onCancel={() => setEditingLog(null)} /> : <>
                        <div className={styles.entryHeader}><span className={`${styles.outcome} ${styles[log.outcome]}`}>{log.outcome}</span><time dateTime={log.climbed_on}>{formatCalendarDate(log.climbed_on)}</time></div>
                        {log.notes && <p className={styles.logNotes}>{log.notes}</p>}
                        <div className={styles.entryActions}>
                          <button type="button" className="btn btn-ghost" onClick={() => { setAddingLog(false); setEditingLog(log); }}>Edit</button>
                          <button type="button" className="btn btn-ghost" onClick={() => void removeLog(log)} disabled={deleteLog.isPending}>Delete</button>
                        </div>
                      </>}
                    </li>)}
                  </ul>}
                </section>
              </FilterDrawer>
            </>
          )}
        </section>
      </main>
    </div>
  );
}
