/** The addresses of the pages of testimonials and the gallery in `app` (docs/slices/P2-09.md). */

export const TESTIMONIALS_PATH = '/admin/testimonials';
export const NEW_TESTIMONIAL_PATH = '/admin/testimonials/new';
export const GALLERY_PATH = '/admin/gallery';
export const GALLERY_UPLOAD_PATH = '/admin/gallery/upload';
export const OWN_TESTIMONIALS_PATH = '/portal/testimonials';

export function testimonialPath(id: string): string {
  return `${TESTIMONIALS_PATH}/${id}`;
}

export function testimonialPhotoPath(id: string): string {
  return `${testimonialPath(id)}/photo`;
}

export function galleryItemPath(id: string): string {
  return `${GALLERY_PATH}/${id}`;
}

export function galleryImagePath(id: string): string {
  return `${galleryItemPath(id)}/image`;
}

export function ownTestimonialPath(season: string): string {
  return `${OWN_TESTIMONIALS_PATH}/${season}`;
}

export function ownPhotoPath(season: string): string {
  return `${ownTestimonialPath(season)}/photo`;
}
