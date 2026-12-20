import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/hooks', () => ({
  useAssetEvents: () => ({ data: [], isLoading: false }),
  useFlagAsset: () => ({ mutate: () => {}, isPending: false }),
}))

import AssetDetail from './AssetDetail'

const ASSET = {
  asset_id: 'AYL_ASSET_0001',
  asset_name: 'Planta de filtración Ponce',
  asset_type: 'water',
  asset_subtype: 'treatment_plant',
  municipality: 'Ponce',
  operator: 'PRASA',
  status: 'active',
  evidence_tier: 'T2',
  lat: 18.01,
  lon: -66.61,
  capacity_mgd: 12.5,
}

const openAsset = (over = {}) => render(
  <MemoryRouter>
    <AssetDetail asset={{ ...ASSET, ...over }} onClose={() => {}} />
  </MemoryRouter>,
)
const allFields = () => screen.getByRole('region', { name: 'All record fields' })

// Clicking an asset pin on the map opens this drawer, so it carries the whole
// record the pin's preview showed: every field with its data type, the source
// fields and the content previews.
describe('AssetDetail — every field of the record', () => {
  it('lists every field with its type and opens with the list shown', () => {
    openAsset({ source_ref: 'https://example.org/inventory.csv' })

    const rows = within(within(allFields()).getByRole('table')).getAllByRole('row')
    expect(rows).toHaveLength(Object.keys(ASSET).length + 2) // + source_ref, + header
    expect(within(allFields()).getByText('capacity_mgd')).toBeInTheDocument()
    expect(within(allFields()).getByRole('heading', { name: /Sources/ })).toBeInTheDocument()
    expect(within(allFields()).getByRole('heading', { name: /Content previews/ })).toBeInTheDocument()
  })

  it('never turns a rejected source into a link there', () => {
    openAsset({ source_ref: 'javascript:alert(1)' })

    expect(within(allFields()).queryAllByRole('link')).toHaveLength(0)
    expect(within(allFields()).getAllByText('javascript:alert(1)').length).toBeGreaterThan(0)
  })

  it('folds the list away and back', () => {
    openAsset()

    fireEvent.click(within(allFields()).getByRole('button', { name: 'Hide' }))
    expect(within(allFields()).queryByRole('table')).not.toBeInTheDocument()
    fireEvent.click(within(allFields()).getByRole('button', { name: 'Show' }))
    expect(within(allFields()).getByRole('table')).toBeInTheDocument()
  })
})
