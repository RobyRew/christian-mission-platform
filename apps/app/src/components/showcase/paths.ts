/**
 * The addresses of the testimonials and of the pictures in `app` (docs/slices/P2-09.md; docs/slices/P1-23.md, section
 * 4). Each is a view of the place Website and has its short address there; the posts and the files of a picture stay
 * under the addresses they had, whose pages lead on.
 */

export const TESTIMONIALS_PATH = '/website/testimonials';
export const PICTURES_PATH = '/website/pictures';
/** Where a new testimonial is posted, and the patterns the frame stands at while a refused post is drawn. */
export const NEW_TESTIMONIAL_PATH = '/admin/testimonials/new';
export const TESTIMONIAL_PLACE = '/website/testimonials/[testimonial]';
export const PICTURE_PLACE = '/website/pictures/[item]';
/** Several pictures put on the site in one post, and the post that adds them. */
export const PICTURES_POST = '/admin/gallery';
export const PICTURES_UPLOAD_PATH = '/admin/gallery/upload';
export const OWN_TESTIMONIALS_PATH = '/portal/testimonials';

/** The form of a new testimonial on the list of them (`?add=1`). */
export const NEW_TESTIMONIAL_ID = 'testimonial-new';
/** Where pictures are added on the list of them (`?add=1`). */
export const ADD_PICTURES_ID = 'pictures-new';

export function testimonialPath(id: string): string {
  return `${TESTIMONIALS_PATH}/${id}`;
}

export function testimonialPost(id: string): string {
  return `/admin/testimonials/${id}`;
}

export function testimonialPhotoPath(id: string): string {
  return `${testimonialPost(id)}/photo`;
}

export function picturePath(id: string): string {
  return `${PICTURES_PATH}/${id}`;
}

export function picturePost(id: string): string {
  return `${PICTURES_POST}/${id}`;
}

export function pictureImagePath(id: string): string {
  return `${picturePost(id)}/image`;
}

export function ownTestimonialPath(season: string): string {
  return `${OWN_TESTIMONIALS_PATH}/${season}`;
}

export function ownPhotoPath(season: string): string {
  return `${ownTestimonialPath(season)}/photo`;
}
