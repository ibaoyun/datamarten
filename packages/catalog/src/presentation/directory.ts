import type {
  CapabilityGroupSummary,
  CapabilitySnapshot,
} from '../catalog.ts'

/** Structured directory view consumed by the blueprint prompt and other readers. */
export interface CapabilityDirectoryView {
  readonly categories: readonly CapabilityGroupSummary[]
}

/** Build the structured capability directory for a snapshot. */
export class BlueprintDirectoryPresenter {
  present(snapshot: CapabilitySnapshot): CapabilityDirectoryView {
    return { categories: snapshot.groups() }
  }
}

/** Render the blueprint capability directory into its existing text format. */
export class BlueprintDirectoryRenderer {
  render(view: CapabilityDirectoryView): string {
    return view.categories
      .map(
        (group) =>
          `- ${group.category}: ${group.subcategories
            .map(
              (subcategory) =>
                `${group.category}/${subcategory.subcategory}(${subcategory.count})`,
            )
            .join(', ')}`,
      )
      .join('\n')
  }
}
