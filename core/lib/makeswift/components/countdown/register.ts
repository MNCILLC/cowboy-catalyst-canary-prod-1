import { Checkbox, Color, Image, Select, Style, TextInput } from '@makeswift/runtime/controls';

import { Countdown } from '@/vibes/soul/sections/countdown';
import { runtime } from '~/lib/makeswift/runtime';

runtime.registerComponent(Countdown, {
  type: 'section-countdown',
  label: 'Sections / Countdown',
  icon: 'text',
  props: {
    className: Style({ properties: [Style.Margin, Style.Padding, Style.Width] }),
    title: TextInput({ label: 'Title', defaultValue: 'The countdown is on' }),
    titleColor: Color({ label: 'Title color', defaultValue: '#3c2015' }),
    numberColor: Color({ label: 'Number color', defaultValue: '#ffe7a7' }),
    labelColor: Color({
      label: 'Label color',
      description: 'Color of the Days, Hours, Minutes, and Seconds labels.',
      defaultValue: '#3c2015',
    }),
    targetDate: TextInput({
      label: 'Target date',
      description: 'YYYY-MM-DD, for example 2027-07-04. Uses each visitor’s local time zone.',
    }),
    targetTime: TextInput({
      label: 'Target time',
      description: '24-hour local time: HH:MM or HH:MM:SS, for example 21:00.',
      defaultValue: '00:00',
    }),
    flip: Select({
      label: 'Flip',
      options: [
        { value: 'half', label: 'Half' },
        { value: 'full', label: 'Full' },
      ],
      defaultValue: 'half',
    }),
    backgroundImage: Image({
      label: 'Background image',
      description:
        'Choose an image for the whole banner. Leave empty to use the original Old West background.',
      format: Image.Format.URL,
    }),
    transparentBackground: Checkbox({
      label: 'Transparent background',
      description:
        'Show only the title, wooden number tiles, and labels over your page background.',
      defaultValue: false,
    }),
    appearance: Select({
      label: 'Style',
      options: [{ value: 'old-west', label: 'Old West' }],
      defaultValue: 'old-west',
    }),
  },
});
