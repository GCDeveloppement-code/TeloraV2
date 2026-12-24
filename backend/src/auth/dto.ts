import { IsBoolean, IsEmail, IsIn, IsString, Length, Matches, MaxLength } from 'class-validator';
export class LoginDto {
  @IsEmail() @MaxLength(200) email: string;
  @IsString() @Length(1, 200) password: string;
}
export class CodeDto {
  @Matches(/^\d{6}$/, { message: 'Le code fait 6 chiffres' }) code: string;
}
export class InviteDto {
  @Matches(/^[A-Za-z0-9_-]{43}$/, { message: 'Lien invalide ou expiré' }) token: string;
}
export class AcceptDto extends InviteDto {
  @IsString() @Length(12, 200, { message: 'Le mot de passe doit faire au moins 12 caractères' }) password: string;
}

export const SKINS = ['braise', 'couleurs', 'contraste', 'classique', 'ocean', 'lagon', 'foret', 'amethyste', 'pivoine', 'ambre', 'aurore', 'ardoise'];
export const ICOS = ['pastilles', 'relief', 'pleines', 'lucide'];

// Affichage d'un compte : listes fermées, rien d'autre n'est gardé en base.
export class DisplayDto {
  @IsIn(SKINS) skin: string;
  @IsIn(ICOS) ico: string;
  @IsIn(['jour', 'nuit', 'auto']) mode: string;
  @IsIn([100, 112, 125]) txt: number;
  @IsIn(['std', 'lisible']) font: string;
  @IsBoolean() hc: boolean;
  @IsBoolean() air: boolean;
  @IsBoolean() under: boolean;
  @IsBoolean() calm: boolean;
  @IsBoolean() grand: boolean;
  @IsBoolean() noico: boolean;
}
