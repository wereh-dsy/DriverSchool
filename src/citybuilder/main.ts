import { CityBuilder } from './CityBuilder';

const root = document.querySelector<HTMLElement>('#citybuilder-root');
if (!root) throw new Error('City Builder root is missing');
const builder = new CityBuilder(root);
(window as unknown as { __cityBuilder: CityBuilder }).__cityBuilder = builder;
