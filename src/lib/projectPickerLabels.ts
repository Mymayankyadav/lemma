import type {ProjectSummary} from '../data/types';

/** Labels describe a path; IDs or slugs remain the selection's value. */
export function projectPickerLabels(projects: readonly Pick<ProjectSummary,'id'|'slug'|'title'>[], key: 'id'|'slug', emptyLabel: string) {
 const counts=new Map<string,number>();
 for(const project of projects)counts.set(project.title,(counts.get(project.title)??0)+1);
 return new Map(projects.map(project=>[
  project[key],(counts.get(project.title)??0)>1||project.title===emptyLabel?project.title+' · '+project.slug:project.title,
 ]));
}
