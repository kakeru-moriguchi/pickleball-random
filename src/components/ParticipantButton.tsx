type Props = {
  id: string; name: string; location: string; selected: boolean; disabled: boolean;
  resting?: boolean; onSelect: () => void;
};

export default function ParticipantButton({ id, name, location, selected, disabled, resting = false, onSelect }: Props) {
  return <button
    type="button"
    className={`participant-button ${resting ? "rest-player" : "player-chip"}`}
    data-player-id={id}
    aria-label={`${name}、${location}`}
    aria-pressed={selected}
    aria-describedby="tap-swap-help"
    disabled={disabled}
    onClick={onSelect}
  >{name}</button>;
}
