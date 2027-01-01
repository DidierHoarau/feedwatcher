// Native CSS @media cannot read var(), so the same breakpoints live in
// variables.css as documented tokens and here for JS layout decisions.
export const BREAKPOINT_MOBILE_PX = 700;
export const BREAKPOINT_TABLET_MIN_PX = 701;
export const BREAKPOINT_TABLET_MAX_PX = 1000;

export const MOBILE_MEDIA_QUERY = `(max-width: ${BREAKPOINT_MOBILE_PX}px)`;
export const TABLET_MEDIA_QUERY = `(min-width: ${BREAKPOINT_TABLET_MIN_PX}px) and (max-width: ${BREAKPOINT_TABLET_MAX_PX}px)`;

export const Z_INDEX = {
  popover: 60,
  modal: 80,
} as const;
