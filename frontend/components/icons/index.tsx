'use client';
// Toutes les icônes de Telora passent par ici : chaque icône se dessine dans la famille
// choisie par la personne (page Affichage). Pastilles et Pleines partagent Phosphor, Relief
// vient de Fluent (chargé seulement si on le choisit), Lucide reste disponible.
// Ajouter une icône : une ligne en bas. Sans dessin dans une famille, c'est celui de Lucide.
import { createContext, useContext, useEffect, useState, type ComponentType, type SVGProps } from 'react';
import * as L from 'lucide-react';
import type { Ico } from '@/lib/display';
import { GLYPHS } from './glyphs';

export type IconProps = Omit<SVGProps<SVGSVGElement>, 'ref' | 'strokeWidth'> & { size?: number; strokeWidth?: number };
export type LucideIcon = ComponentType<IconProps>;

const Fam = createContext<{ ico: Ico; relief: Record<string, string> | null }>({ ico: 'lucide', relief: null });
let loaded: Record<string, string> | null = null;
const loadRelief = () => import('./relief').then((m) => (loaded = m.RELIEF));

export function IconFamily({ ico, children }: { ico: Ico; children: React.ReactNode }) {
  const [relief, setRelief] = useState(loaded);
  useEffect(() => { if (ico === 'relief' && !relief) loadRelief().then(setRelief).catch(() => null); }, [ico, relief]);
  return (
    <Fam.Provider value={{ ico, relief }}>
      {ico === 'relief' && <ReliefDefs />}
      {children}
    </Fam.Provider>
  );
}
export function ReliefDefs() {
  return <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true"><defs><linearGradient id="tg" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#ffc79c" /><stop offset=".45" stopColor="#ff6f52" /><stop offset="1" stopColor="#c2265a" /></linearGradient></defs></svg>;
}

// Même boîte dans toutes les familles : changer d'icônes ne déplace rien.
function mk(Lu: L.LucideIcon, k: string): LucideIcon {
  const I = ({ size = 24, className = '', strokeWidth, ...p }: IconProps) => {
    const { ico, relief } = useContext(Fam);
    const box = { width: size + 2, height: size + 2, viewBox: '1 1 22 22', className: `so ${className}` };
    const g = ico === 'lucide' ? null : (ico === 'relief' && relief?.[k]) || GLYPHS[k];
    if (!g) return <Lu {...box} strokeWidth={strokeWidth} aria-hidden={p['aria-label'] ? undefined : true} {...p} />;
    return <svg xmlns="http://www.w3.org/2000/svg" fill="none" aria-hidden={p['aria-label'] ? undefined : true} {...box} {...p} dangerouslySetInnerHTML={{ __html: g }} />;
  };
  I.displayName = k;
  return I;
}

export const Accessibility = mk(L.Accessibility, 'accessibility');
export const Activity = mk(L.Activity, 'activity');
export const AlertTriangle = mk(L.AlertTriangle, 'triangle-alert');
export const ArrowDownLeft = mk(L.ArrowDownLeft, 'arrow-down-left');
export const ArrowLeft = mk(L.ArrowLeft, 'arrow-left');
export const ArrowRightLeft = mk(L.ArrowRightLeft, 'arrow-left-right');
export const ArrowUpRight = mk(L.ArrowUpRight, 'arrow-up-right');
export const AtSign = mk(L.AtSign, 'at-sign');
export const AudioLines = mk(L.AudioLines, 'audio-lines');
export const Ban = mk(L.Ban, 'ban');
export const BarChart3 = mk(L.BarChart3, 'chart-column');
export const Bell = mk(L.Bell, 'bell');
export const BellOff = mk(L.BellOff, 'bell-off');
export const BookUser = mk(L.BookUser, 'book-user');
export const Box = mk(L.Box, 'box');
export const Braces = mk(L.Braces, 'braces');
export const Building2 = mk(L.Building2, 'building-2');
export const Cable = mk(L.Cable, 'cable');
export const CalendarClock = mk(L.CalendarClock, 'calendar-clock');
export const Car = mk(L.Car, 'car');
export const Check = mk(L.Check, 'check');
export const CheckCircle2 = mk(L.CheckCircle2, 'circle-check');
export const ChevronDown = mk(L.ChevronDown, 'chevron-down');
export const ChevronLeft = mk(L.ChevronLeft, 'chevron-left');
export const ChevronRight = mk(L.ChevronRight, 'chevron-right');
export const CircleDot = mk(L.CircleDot, 'circle-dot');
export const CircleHelp = mk(L.CircleHelp, 'circle-help');
export const Clock = mk(L.Clock, 'clock');
export const Copy = mk(L.Copy, 'copy');
export const CornerDownRight = mk(L.CornerDownRight, 'corner-down-right');
export const Cpu = mk(L.Cpu, 'cpu');
export const Crosshair = mk(L.Crosshair, 'crosshair');
export const Download = mk(L.Download, 'download');
export const ExternalLink = mk(L.ExternalLink, 'external-link');
export const Eye = mk(L.Eye, 'eye');
export const EyeOff = mk(L.EyeOff, 'eye-off');
export const FileText = mk(L.FileText, 'file-text');
export const Filter = mk(L.Filter, 'filter');
export const FlaskConical = mk(L.FlaskConical, 'flask-conical');
export const GitFork = mk(L.GitFork, 'git-fork');
export const Grid3x3 = mk(L.Grid3x3, 'grid-3x3');
export const GripVertical = mk(L.GripVertical, 'grip-vertical');
export const Hand = mk(L.Hand, 'hand');
export const Hash = mk(L.Hash, 'hash');
export const Heading = mk(L.Heading, 'heading');
export const Headphones = mk(L.Headphones, 'headphones');
export const Headset = mk(L.Headset, 'headset');
export const History = mk(L.History, 'history');
export const Home = mk(L.Home, 'house');
export const ImagePlus = mk(L.ImagePlus, 'image-plus');
export const Info = mk(L.Info, 'info');
export const KeyRound = mk(L.KeyRound, 'key-round');
export const Languages = mk(L.Languages, 'languages');
export const Layers = mk(L.Layers, 'layers');
export const LayoutGrid = mk(L.LayoutGrid, 'layout-grid');
export const Link2 = mk(L.Link2, 'link');
export const List = mk(L.List, 'list');
export const ListOrdered = mk(L.ListOrdered, 'list-ordered');
export const Loader2 = mk(L.Loader2, 'loader');
export const LocateFixed = mk(L.LocateFixed, 'locate-fixed');
export const Lock = mk(L.Lock, 'lock');
export const LogOut = mk(L.LogOut, 'log-out');
export const Mail = mk(L.Mail, 'mail');
export const Map = mk(L.Map, 'map');
export const MapPin = mk(L.MapPin, 'map-pin');
export const Megaphone = mk(L.Megaphone, 'megaphone');
export const Mic = mk(L.Mic, 'mic');
export const Minus = mk(L.Minus, 'minus');
export const MonitorSmartphone = mk(L.MonitorSmartphone, 'monitor-smartphone');
export const Moon = mk(L.Moon, 'moon');
export const MousePointer2 = mk(L.MousePointer2, 'mouse-pointer-2');
export const Move = mk(L.Move, 'move');
export const Music = mk(L.Music, 'music');
export const Network = mk(L.Network, 'network');
export const PackagePlus = mk(L.PackagePlus, 'package-plus');
export const Pause = mk(L.Pause, 'pause');
export const PenLine = mk(L.PenLine, 'pen-line');
export const Pencil = mk(L.Pencil, 'pencil');
export const Pentagon = mk(L.Pentagon, 'pentagon');
export const Phone = mk(L.Phone, 'phone');
export const PhoneCall = mk(L.PhoneCall, 'phone-call');
export const PhoneForwarded = mk(L.PhoneForwarded, 'phone-forwarded');
export const PhoneIncoming = mk(L.PhoneIncoming, 'phone-incoming');
export const PhoneMissed = mk(L.PhoneMissed, 'phone-missed');
export const PhoneOff = mk(L.PhoneOff, 'phone-off');
export const PhoneOutgoing = mk(L.PhoneOutgoing, 'phone-outgoing');
export const Play = mk(L.Play, 'play');
export const PlugZap = mk(L.PlugZap, 'plug-zap');
export const Plus = mk(L.Plus, 'plus');
export const Radar = mk(L.Radar, 'radar');
export const Radio = mk(L.Radio, 'radio');
export const RefreshCw = mk(L.RefreshCw, 'refresh-cw');
export const RotateCcw = mk(L.RotateCcw, 'rotate-ccw');
export const RotateCw = mk(L.RotateCw, 'rotate-cw');
export const Route = mk(L.Route, 'route');
export const Satellite = mk(L.Satellite, 'satellite');
export const Save = mk(L.Save, 'save');
export const ScrollText = mk(L.ScrollText, 'scroll-text');
export const Search = mk(L.Search, 'search');
export const Server = mk(L.Server, 'server');
export const Settings2 = mk(L.Settings2, 'settings');
export const Shield = mk(L.Shield, 'shield');
export const ShieldAlert = mk(L.ShieldAlert, 'shield-alert');
export const ShieldCheck = mk(L.ShieldCheck, 'shield-check');
export const Shuffle = mk(L.Shuffle, 'shuffle');
export const SlidersHorizontal = mk(L.SlidersHorizontal, 'sliders-horizontal');
export const Smartphone = mk(L.Smartphone, 'smartphone');
export const Sparkles = mk(L.Sparkles, 'sparkles');
export const Split = mk(L.Split, 'split');
export const Square = mk(L.Square, 'square');
export const SquareParking = mk(L.SquareParking, 'square-parking');
export const Star = mk(L.Star, 'star');
export const Sun = mk(L.Sun, 'sun');
export const Timer = mk(L.Timer, 'timer');
export const Trash2 = mk(L.Trash2, 'trash-2');
export const TriangleAlert = mk(L.TriangleAlert, 'triangle-alert');
export const Undo2 = mk(L.Undo2, 'undo-2');
export const Unlink = mk(L.Unlink, 'unlink');
export const Upload = mk(L.Upload, 'upload');
export const User = mk(L.User, 'user');
export const UserPlus = mk(L.UserPlus, 'user-plus');
export const UserRound = mk(L.UserRound, 'user-round');
export const Users = mk(L.Users, 'users');
export const Video = mk(L.Video, 'video');
export const Voicemail = mk(L.Voicemail, 'voicemail');
export const Volume2 = mk(L.Volume2, 'volume-2');
export const Waypoints = mk(L.Waypoints, 'waypoints');
export const Wifi = mk(L.Wifi, 'wifi');
export const Workflow = mk(L.Workflow, 'workflow');
export const Wrench = mk(L.Wrench, 'wrench');
export const X = mk(L.X, 'x');
export const XCircle = mk(L.XCircle, 'circle-x');
export const Zap = mk(L.Zap, 'zap');
