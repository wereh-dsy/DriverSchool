import lightUrl from './assets/xt5/NotoSansSC-Light-subset.ttf';
import regularUrl from './assets/xt5/NotoSansSC-Regular-subset.ttf';
import licenceUrl from './assets/xt5/NotoSansSC-OFL.txt?url';

export const XT5_TEXT_FONT = '"XT5 Instrument Sans SC", "Noto Sans CJK SC", "Microsoft YaHei UI", sans-serif';
let loading: Promise<void> | undefined;

/** Small offline subsets for fixed HMI labels and Latin/numeric text; shared once across XT5 instances. */
export function prepareXT5Typography(): Promise<void> {
  if (typeof FontFace === 'undefined') return Promise.resolve();
  return loading ??= Promise.all([[lightUrl, '300'], [regularUrl, '400']].map(async ([url, weight]) => {
    const font = new FontFace('XT5 Instrument Sans SC', `url("${url}")`, { weight });
    document.fonts.add(font); await font.load();
  })).then(() => { console.info('XT5 instrument typography: Noto Sans SC, SIL OFL 1.1.', licenceUrl); })
    .catch(error => { loading = undefined; throw error; });
}
