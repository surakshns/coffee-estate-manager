import { OurEstate } from './OurEstate'
import { useEstateHoldings } from '../hooks/useEstateHoldings'

type WorkspaceProps = { userId: string; email?: string | null; onExit?: () => void; onOpenMenu?: () => void }
export function OurEstateWorkspace(props: WorkspaceProps) {
  return <AccountEstateWorkspace key={props.userId} {...props} />
}

function AccountEstateWorkspace({ userId, email, onExit, onOpenMenu }: WorkspaceProps) {
  const { status, loading, mutating, error, totals, coverage, refresh, choose, include, exclude, restore, loadedRecord } = useEstateHoldings(userId)
  return <>
    {error && !status && <div className="app-banner" role="alert"><p>{error}</p><button type="button" className="button-secondary" disabled={loading} onClick={() => void refresh()}>Retry private markers</button></div>}
    <OurEstate userId={userId} email={email} onExit={onExit} onOpenMenu={onOpenMenu} targetName={status?.holderName} holderAliases={status?.holderAliases}
      ownershipMatches={status?.matches.map(match => match.identity)} ownershipLoading={loading}
      manuallyIncludedMatches={status?.matches.filter(match => match.manuallyIncluded).map(match => match.identity)}
      excludedOwnershipMatches={status?.excludedIdentities ?? status?.excludedMatches?.map(match => match.identity)} ownershipSaving={mutating}
      ownershipError={error} ownershipStatus={coverage} ownershipTotalAcres={totals.knownAcres}
      ownershipRecordCount={totals.uniqueRecords} onRefreshOwnership={() => void refresh()}
      onRtcRecord={loadedRecord} onChooseHolder={choose} onIncludeOwnership={include} onExcludeOwnership={exclude} onRestoreOwnership={restore} />
  </>
}
