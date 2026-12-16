//! The order variations are listed in: by the number in the label, so
//! "50 ml" comes before "100 ml".

/// Sort key of a folded (lowercase, unaccented) variant label: plain string
/// comparison of two keys orders the numbers inside them by value. Every run
/// of digits is written after its length (`50` → `0250`, `100` → `03100`),
/// so a longer number is a larger one. Digits after a decimal comma keep
/// their text: "7,10" comes before "7,5". Units aren't converted: "1 l"
/// comes before "500 ml".
///
/// ```
/// use catalog_domain::label_sort_key;
/// assert!(label_sort_key("50 ml") < label_sort_key("100 ml"));
/// ```
pub fn label_sort_key(folded: &str) -> String {
    let mut key = String::with_capacity(folded.len() + 4);
    let mut rest = folded;
    while let Some(start) = rest.find(|c: char| c.is_ascii_digit()) {
        let (text, tail) = rest.split_at(start);
        let end = tail
            .find(|c: char| !c.is_ascii_digit())
            .unwrap_or(tail.len());
        let (digits, after) = tail.split_at(end);
        // Text is a lone comma only between two numbers: the first run of a
        // label has nothing in `key` yet.
        let is_fraction = text == "," && !key.is_empty();
        key.push_str(text);
        if is_fraction {
            key.push_str(digits);
        } else {
            push_number(&mut key, digits);
        }
        rest = after;
    }
    key.push_str(rest);
    key
}

/// Two length digits are enough: a label has at most 60 characters.
fn push_number(key: &mut String, digits: &str) {
    let digits = digits.trim_start_matches('0');
    key.push_str(&format!("{:02}", digits.len()));
    key.push_str(digits);
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;

    use super::*;

    fn sorted(mut labels: Vec<&str>) -> Vec<&str> {
        labels.sort_by_key(|label| label_sort_key(label));
        labels
    }

    #[test]
    fn numbers_order_by_value_not_by_digit() {
        assert_eq!(
            sorted(vec!["100 ml", "1000 ml", "50 ml", "9 ml"]),
            ["9 ml", "50 ml", "100 ml", "1000 ml"]
        );
        assert_eq!(
            sorted(vec!["cor 12", "cor 2", "cor 2 fosco"]),
            ["cor 2", "cor 2 fosco", "cor 12"]
        );
        assert_eq!(
            sorted(vec!["2 x 100 ml", "2 x 50 ml", "1 x 100 ml"]),
            ["1 x 100 ml", "2 x 50 ml", "2 x 100 ml"]
        );
    }

    #[test]
    fn decimals_order_by_value() {
        assert_eq!(
            sorted(vec!["10 g", "7,5 g", "7,10 g", "7 g", "8 g", "0,5 g"]),
            ["0,5 g", "7 g", "7,10 g", "7,5 g", "8 g", "10 g"]
        );
    }

    #[test]
    fn labels_without_numbers_keep_the_alphabet() {
        assert_eq!(label_sort_key("vermelho"), "vermelho");
        assert_eq!(label_sort_key(""), "");
        assert_eq!(sorted(vec!["p", "azul", "m"]), ["azul", "m", "p"]);
    }

    #[test]
    fn leading_zeros_and_a_label_of_sixty_digits_compare_by_value() {
        assert_eq!(label_sort_key("050 ml"), label_sort_key("50 ml"));
        assert!(label_sort_key(&"9".repeat(59)) < label_sort_key(&"1".repeat(60)));
        assert!(label_sort_key(",5") > label_sort_key(",4"));
    }

    proptest! {
        #[test]
        fn any_two_whole_numbers_order_by_value(a in 0u64.., b in 0u64.., unit in "[a-z ]{0,5}") {
            let key = |n: u64| label_sort_key(&format!("{n}{unit}"));
            prop_assert_eq!(key(a).cmp(&key(b)), a.cmp(&b));
        }
    }
}
