import { NativeModules } from 'react-native';
import {unitsFor} from './units';
const settings=NativeModules.SettingsManager?.settings;
export const display=unitsFor(settings?.AppleLocale??settings?.AppleLanguages?.[0]??Intl.DateTimeFormat().resolvedOptions().locale);
