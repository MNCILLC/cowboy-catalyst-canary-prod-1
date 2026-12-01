import {
  Checkbox,
  Color,
  Font,
  Image,
  Number,
  Select,
  Style,
  TextInput,
} from '@makeswift/runtime/controls';

import { Countdown } from '@/vibes/soul/sections/countdown';
import { runtime } from '~/lib/makeswift/runtime';

runtime.registerComponent(Countdown, {
  type: 'section-countdown',
  label: 'Sections / Countdown',
  icon: 'text',
  props: {
    className: Style({ properties: [Style.Margin, Style.Padding, Style.Width] }),
    bannerHeight: Number({
      label: 'Banner height',
      description:
        'Height in pixels. Content scales down to fit. Leave empty for automatic sizing.',
      min: 1,
      step: 1,
      suffix: 'px',
    }),
    title: TextInput({ label: 'Title', defaultValue: 'The countdown is on' }),
    titleColor: Color({
      label: 'Title color',
      description: 'Clear to use the selected style’s default title color.',
    }),
    titleFont: Font({
      label: 'Title font',
      description: 'Clear to use the selected style’s default title font.',
    }),
    titleFontSize: Number({
      label: 'Title font size',
      description: 'Fixed size in pixels. Leave empty for automatic responsive sizing.',
      min: 1,
      step: 1,
      suffix: 'px',
    }),
    numberColor: Color({
      label: 'Number color',
      description: 'Clear to use the selected style’s default number color.',
    }),
    numberOpacity: Number({
      label: 'Number opacity',
      description: 'Opacity of the numbers only, including the Painted effect.',
      defaultValue: 100,
      min: 0,
      max: 100,
      step: 1,
      suffix: '%',
    }),
    numberFont: Font({
      label: 'Number font',
      description: 'Clear to use the selected style’s default number font.',
    }),
    numberFontSize: Number({
      label: 'Number font size',
      description: 'Fixed size in pixels. Leave empty for automatic responsive sizing.',
      min: 1,
      step: 1,
      suffix: 'px',
    }),
    numberEffect: Select({
      label: 'Effect',
      description: 'Finish applied to the numbers. Painted adds dry-brush texture and rough edges.',
      options: [
        { value: 'none', label: 'None' },
        { value: 'painted', label: 'Painted' },
      ],
      defaultValue: 'none',
    }),
    tileBackgroundImage: Image({
      label: 'Tile background image',
      description:
        'Choose an image for all number tiles. Leave empty to use the rustic wood texture.',
      format: Image.Format.URL,
    }),
    labelColor: Color({
      label: 'Label color',
      description:
        'Color of all four unit labels. Clear to use the selected style’s default label color.',
    }),
    labelFont: Font({
      label: 'Label font',
      description:
        'Font for all four unit labels. Clear to use the selected style’s default label font.',
    }),
    labelFontSize: Number({
      label: 'Label font size',
      description:
        'Size of all four unit labels in pixels. Leave empty for automatic responsive sizing.',
      min: 1,
      step: 1,
      suffix: 'px',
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
