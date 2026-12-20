import type {UiComponentDef} from '../define';
import Badge from './Badge';
import Box from './Box';
import Button from './Button';
import Card from './Card';
import Chart from './Chart';
import Checkbox from './Checkbox';
import Divider from './Divider';
import Form from './Form';
import Heading from './Heading';
import Input from './Input';
import Metric from './Metric';
import Select from './Select';
import Slider from './Slider';
import State from './State';
import Tab from './Tab';
import Table from './Table';
import Tabs from './Tabs';
import Text from './Text';
import UI from './UI';

/** Every component in prompt order. A new component is one file here plus its view in `components/chat/interactive/ui/`. */
export const UI_COMPONENTS: readonly UiComponentDef[] = [
	UI,
	State,
	Card,
	Box,
	Heading,
	Text,
	Badge,
	Metric,
	Divider,
	Tabs,
	Tab,
	Table,
	Chart,
	Slider,
	Checkbox,
	Select,
	Input,
	Button,
	Form,
];
